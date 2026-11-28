import type { OpenCodeClient, SessionInfo } from "@opencode/client";
import { ContextSourceRpc } from "./context/context-rpc.js";
import { parseContextSources } from "./context/context-sources.js";
import type { ContextSources } from "./context/context-sources.js";
import type { ReadActiveSessions } from "./performance-monitor.js";
import { modelKey } from "../core/usage.js";
import type { PriceCatalog, UsageMessage } from "../core/types.js";

export type Session = Pick<SessionInfo, "id" | "parentID" | "fork" | "model" | "location" | "title" | "revert">
  & Partial<Pick<SessionInfo, "time">>;
export interface Page<T> { data: T[]; cursor: { next?: string | null; previous?: string | null } }
/** Active model of the viewed session plus the location's current resolved price catalog. */
export interface ActiveModel {
  label: string;
  catalog: PriceCatalog;
  context?: number | undefined;
}
export interface UsageSource {
  session(id: string, signal: AbortSignal): Promise<Session>;
  children(id: string, cursor: string | undefined, signal: AbortSignal): Promise<Page<Session>>;
  messages(id: string, cursor: string | undefined, signal: AbortSignal): Promise<Page<UsageMessage>>;
  model(session: Session, signal: AbortSignal): Promise<ActiveModel>;
  composition?(session: Session, signal: AbortSignal): Promise<ContextSources | undefined>;
  active?: ReadActiveSessions;
}

export function createSource(client: OpenCodeClient): UsageSource {
  return {
    async active(signal) {
      // V2 returns the complete process-wide foreground-drain set, already unwrapped
      // by the Promise client. Cached TUI status can still be stale after reconnect.
      const active = await client.session.active({ signal });
      if (!active || typeof active !== "object" || Array.isArray(active)
        || Object.values(active).some(value => !value || value.type !== "running")) {
        throw new Error("Invalid active session snapshot");
      }
      return new Set(Object.keys(active));
    },
    session: (sessionID, signal) => client.session.get({ sessionID }, { signal }),
    children: (parentID, cursor, signal) => client.session.list(cursor ? { cursor } : { parentID, order: "asc", limit: 100 }, { signal }),
    // Unlike session.context(), message.list() includes pre-compaction history.
    messages: (sessionID, cursor, signal) => client.message.list(cursor ? { sessionID, cursor } : { sessionID, order: "asc", limit: 100 }, { signal }),
    async model(session, signal) {
      const input = { location: session.location };
      const selected = session.model;
      const models = (await client.model.list(input, { signal })).data;
      const model = selected
        ? models.find(m => m.providerID === selected.providerID && m.id === selected.id)
        : (await client.model.default(input, { signal })).data ?? undefined;
      const catalog = new Map(models.map(value => [modelKey(value), value.cost] as const));
      if (model && !catalog.has(modelKey(model))) catalog.set(modelKey(model), model.cost);
      return {
        label: model ? `${model.providerID}/${model.id}` : selected ? `${selected.providerID}/${selected.id}` : "Default model",
        catalog,
        context: model?.limit?.context,
      };
    },
    async composition(session, signal) {
      const response = await client.rpc(ContextSourceRpc).latest({ sessionID: session.id }, { location: session.location, signal });
      if (!response || typeof response !== "object" || !("estimate" in response)) return undefined;
      return parseContextSources(response.estimate);
    },
  };
}

export async function pages<T>(read: (cursor?: string) => Promise<Page<T>>, signal: AbortSignal): Promise<T[]> {
  const result: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await read(cursor);
    signal.throwIfAborted();
    result.push(...page.data);
    cursor = page.cursor.next ?? undefined;
    if (cursor && seen.has(cursor)) throw new Error("Repeated pagination cursor");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return result;
}

export interface Snapshot {
  rootID: string;
  viewedID: string;
  sessions: Map<string, Session>;
  messages: Map<string, Map<string, UsageMessage>>;
  model: ActiveModel;
}

/** A changed set permits reuse of unchanged histories. Omitting it forces a full read. */
export async function loadSnapshot(
  source: UsageSource, sessionID: string, signal: AbortSignal,
  previous?: Snapshot, changed?: ReadonlySet<string>,
): Promise<Snapshot> {
  const viewed = await source.session(sessionID, signal);
  let root = viewed;
  const ancestors = new Set<string>();
  while (root.parentID) {
    if (ancestors.has(root.id)) throw new Error("Cyclic session ancestry");
    ancestors.add(root.id);
    signal.throwIfAborted();
    root = await source.session(root.parentID, signal);
  }
  const sessions = new Map<string, Session>([[root.id, root]]);
  const messages = new Map<string, Map<string, UsageMessage>>();
  const cache = previous?.rootID === root.id && previous.viewedID === viewed.id && changed
    ? previous.messages : undefined;
  // Traverse every branch so additions and removals replace the tree atomically. Each
  // wave reads at most four sessions concurrently; pagination within one stays ordered.
  let frontier = [root];
  while (frontier.length) {
    const next: Session[] = [];
    for (let offset = 0; offset < frontier.length; offset += 4) {
      signal.throwIfAborted();
      const batch = frontier.slice(offset, offset + 4);
      const results = await Promise.all(batch.map(async session => {
        const reused = !changed?.has(session.id) ? cache?.get(session.id) : undefined;
        const children = await pages(cursor => source.children(session.id, cursor, signal), signal);
        const history = reused ?? new Map((await pages(cursor => source.messages(session.id, cursor, signal), signal))
          .map(message => [message.id, message]));
        return { session, children, history };
      }));
      for (const { session, children, history } of results) {
        messages.set(session.id, history);
        for (const child of children) {
          if (child.parentID !== session.id) throw new Error("Unexpected child session");
          if (!sessions.has(child.id)) {
            sessions.set(child.id, child);
            next.push(child);
          }
        }
      }
    }
    frontier = next;
  }
  if (!sessions.has(viewed.id)) throw new Error("Session tree changed during refresh");
  sessions.set(viewed.id, viewed);
  const model = await source.model(viewed, signal);
  signal.throwIfAborted();
  return { rootID: root.id, viewedID: viewed.id, sessions, messages, model };
}

/** History of the viewed session only, in API order (`order: "asc"`). */
export function viewedMessages(snapshot: Snapshot): readonly UsageMessage[] {
  return [...(snapshot.messages.get(snapshot.viewedID)?.values() ?? [])];
}

export function* uniqueMessages(snapshot: Snapshot): Iterable<UsageMessage> {
  const seen = new Set<string>();
  for (const [sessionID, messages] of snapshot.messages) {
    const session = snapshot.sessions.get(sessionID)!;
    for (const message of messages.values()) {
      // 2.0.9 projectFork copies history with IDs `${forkMessageID}_${sourceSeq}`.
      // Those calls belong to the source session, even though the copy has a new ID.
      // A fork is a separate root (fork.sessionID is not parentID).
      if (session.fork && /_\d+$/.test(message.id)) continue;
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      yield message;
    }
  }
}
