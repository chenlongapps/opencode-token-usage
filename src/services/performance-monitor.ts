import {
  estimateSlow, estimatedLiveTps, FAST_MIN_BYTES, LIVE_SAMPLE_MS, LIVE_WINDOW_MS,
  performanceWithObservations, preparePerformance, reasoningVisibility, smoothLiveTps, SLOW_WINDOW_MS,
} from "../core/performance.js";
import type {
  FirstTokenObservation, PerformanceSummary, PreparedPerformance, ReasoningVisibility, StreamSample,
} from "../core/performance.js";
import type { UsageMessage } from "../core/types.js";

export interface PerformanceEvent {
  type: string;
  data: unknown;
  id?: string;
  created?: number;
}

interface ActiveStep {
  messageID: string;
  sessionID: string;
  started: number;
  first?: number;
  nativeFirst?: boolean;
  last?: number;
  streamed?: number;
  finishedAt?: number;
  reconciledAt?: number;
  /** Local monotonic age and revision guard for asynchronous activity snapshots. */
  checkedAt: number;
  revision: number;
  /** Server event watermark, compared only with other server timestamps. */
  latest: number;
  /** Inferred inactivity can be revoked by newer live activity during retention. */
  inactive?: boolean;
  /** All observable bytes for this response, including expired windows and the baseline. */
  bytes: number;
  samples: StreamSample[];
  bucketStarted?: number;
  observedAt?: number;
  fastSince?: number;
  slowSince?: number;
  slowQuiet?: number;
  /** A known tool/retry boundary, not a step ending or a TTFT cutoff. */
  sampleBoundary?: number;
  /** Provider metadata for the currently open reasoning fragment. */
  reasoning?: ReasoningVisibility;
  live?: { tps: number; duration: number; expiresAt: number };
  smoothedAt?: number;
  events: Set<string>;
}

interface RuntimeObservation extends FirstTokenObservation {
  expiresAt?: number;
}

export type ReadActiveSessions = (signal: AbortSignal) => Promise<ReadonlySet<string>>;
export interface PerformanceOptions {
  retention?: number;
  monotonic?: () => number;
  active?: ReadActiveSessions | undefined;
}

export type PerformanceSubscribe = (listener: (event: PerformanceEvent) => void) => () => void;
export type PerformanceListener = (sessionID: string) => void;

const utf8 = new TextEncoder();
/** Quiet streams need a server liveness check, not a maximum tool-wait duration. */
export const ACTIVITY_CHECK_MS = 60_000;

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Captures streaming performance for every session for one plugin lifetime. */
export class PerformanceMonitor {
  private active = new Map<string, ActiveStep>();
  private observed = new Map<string, RuntimeObservation>();
  private listeners = new Set<PerformanceListener>();
  private cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  private synchronization: AbortController | undefined;
  private disposed = false;
  private readonly unsubscribe: (() => void) | undefined;
  private readonly retention: number;
  private readonly monotonic: () => number;
  private readonly readActive: ReadActiveSessions | undefined;

  constructor(subscribe?: PerformanceSubscribe, options: PerformanceOptions = {}) {
    this.retention = options.retention ?? 60_000;
    this.monotonic = options.monotonic ?? (() => performance.now());
    this.readActive = options.active;
    this.unsubscribe = subscribe?.(event => this.handle(event));
  }

  listen(listener: PerformanceListener) {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe?.();
    this.synchronization?.abort();
    clearTimeout(this.cleanupTimer);
    this.cleanupTimer = undefined;
    this.listeners.clear();
    this.active.clear();
    this.observed.clear();
  }

  private key(sessionID: string, messageID: string) { return `${sessionID}\0${messageID}`; }

  private publish(sessionID: string) {
    for (const listener of this.listeners) listener(sessionID);
  }

  private deleteSession(sessionID: string) {
    for (const [key, step] of this.active) if (step.sessionID === sessionID) this.active.delete(key);
    for (const [key, sample] of this.observed) if (sample.sessionID === sessionID) this.observed.delete(key);
    this.scheduleCleanup();
  }

  private resetLive(step: ActiveStep) {
    step.samples = [];
    delete step.bucketStarted;
    delete step.observedAt;
    delete step.fastSince;
    delete step.slowSince;
    delete step.slowQuiet;
    delete step.live;
    delete step.smoothedAt;
  }

  private breakDelivery(step: ActiveStep, time: number) {
    const wasLive = step.live !== undefined;
    step.sampleBoundary = time;
    this.resetLive(step);
    if (wasLive) this.publish(step.sessionID);
  }

  private recordDelta(step: ActiveStep, time: number, bytes: number) {
    const now = this.monotonic();
    const last = step.samples.at(-1);
    const gap = last ? time - last.time : 0; // Server time, used only against server time.
    if (gap >= (step.slowQuiet ?? SLOW_WINDOW_MS)) this.resetLive(step);
    if (gap >= LIVE_WINDOW_MS || (step.observedAt !== undefined && now - step.observedAt >= LIVE_WINDOW_MS)) {
      step.fastSince = time;
      delete step.smoothedAt;
    }
    const batch = step.samples.at(-1);
    if (batch && step.bucketStarted !== undefined && time - step.bucketStarted < LIVE_SAMPLE_MS) {
      // Include a whole delivery burst in one batch, including the initial baseline.
      batch.time = time;
      batch.bytes += bytes;
    } else {
      step.bucketStarted = time;
      step.samples.push({ time, bytes });
    }
    // Keep at most ~301 entries (100ms batches); once fast TPS is established,
    // batches older than its window can't seed either estimate.
    const oldest = Math.max(time - SLOW_WINDOW_MS, (step.slowSince ?? -Infinity) - LIVE_WINDOW_MS);
    while (step.samples[0]!.time < oldest) step.samples.shift();
    step.observedAt = now;

    // Fast readiness is response-wide and survives window resets.
    if (step.bytes >= FAST_MIN_BYTES) {
      const cutoff = Math.max(step.fastSince ?? -Infinity, time - LIVE_WINDOW_MS);
      let start = step.samples.length - 1;
      while (start > 0 && step.samples[start - 1]!.time >= cutoff) start--;
      const raw = estimatedLiveTps(step.samples, start);
      if (raw !== undefined) {
        const previous = step.smoothedAt === undefined ? undefined : step.live;
        const elapsed = time - (step.smoothedAt ?? time);
        if (previous && elapsed < LIVE_SAMPLE_MS) previous.expiresAt = now + LIVE_WINDOW_MS;
        else {
          step.live = {
            tps: smoothLiveTps(previous?.tps, raw, elapsed),
            duration: time - step.samples[start]!.time,
            expiresAt: now + LIVE_WINDOW_MS,
          };
          step.smoothedAt = time;
        }
        step.slowSince = time;
        delete step.slowQuiet;
        return;
      }
    }

    delete step.smoothedAt;
    const slow = estimateSlow(step.samples, step.slowSince ?? -Infinity);
    if (slow && slow.restartAt === undefined) {
      step.slowQuiet = slow.quiet;
      step.live = { tps: slow.tps, duration: slow.duration, expiresAt: now + slow.quiet };
    } else {
      if (slow) step.slowSince = slow.restartAt;
      delete step.live;
    }
  }

  private touch(step: ActiveStep, created?: number) {
    step.revision++;
    step.checkedAt = this.monotonic();
    if (finite(created)) step.latest = Math.max(step.latest, created);
    // A live event wins over an inactive snapshot taken just before it arrived.
    if (step.inactive) {
      delete step.finishedAt;
      delete step.inactive;
      const sample = this.observed.get(this.key(step.sessionID, step.messageID));
      if (sample) delete sample.expiresAt;
    }
  }

  private finish(step: ActiveStep, inactive = false) {
    if (step.finishedAt !== undefined && (inactive || !step.inactive)) return;
    step.finishedAt ??= this.monotonic();
    step.inactive = inactive;
    step.revision++;
    const key = this.key(step.sessionID, step.messageID);
    const sample = this.observed.get(key);
    if (sample) sample.expiresAt = step.finishedAt + this.retention;
    this.resetLive(step);
    this.publish(step.sessionID);
  }

  /** One shared, history-free read covers offscreen sessions too. Failures are not idle. */
  private async checkActivity(force = false) {
    if (this.disposed || !this.readActive) return;
    if (this.synchronization) {
      if (!force) return;
      this.synchronization.abort();
      this.synchronization = undefined;
    }
    const now = this.monotonic();
    const unfinished = [...this.active.values()].filter(step => step.finishedAt === undefined);
    if (!unfinished.length || (!force && !unfinished.some(step => now - step.checkedAt >= ACTIVITY_CHECK_MS))) return;
    // The endpoint is process-wide: use each read for every tracked unfinished step,
    // rather than issuing one request per staggered session deadline.
    const candidates = new Map(unfinished.map(step => [step, step.revision]));
    const request = new AbortController();
    this.synchronization = request;
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)]);
    let onAbort: () => void = () => {};
    try {
      // Also bound readers that fail to cooperate with cancellation.
      const active = await Promise.race([
        this.readActive(signal),
        new Promise<never>((_, reject) => {
          onAbort = () => reject(signal.reason);
          signal.addEventListener("abort", onAbort, { once: true });
          if (signal.aborted) onAbort();
        }),
      ]);
      if (this.disposed || signal.aborted || this.synchronization !== request) return;
      for (const [step, revision] of candidates) {
        if (this.active.get(this.key(step.sessionID, step.messageID)) !== step || step.revision !== revision) continue;
        if (!active.has(step.sessionID)) this.finish(step, true);
      }
    } catch { /* Preserve quiet tools/retries when server activity is unknown. */ }
    finally {
      signal.removeEventListener("abort", onAbort);
      request.abort();
      if (this.synchronization === request) {
        this.synchronization = undefined;
        for (const [step, revision] of candidates) {
          if (step.revision === revision) step.checkedAt = this.monotonic();
        }
        this.scheduleCleanup();
      }
    }
  }

  private prune() {
    const monotonic = this.monotonic();
    const changed = new Set<string>();
    for (const [key, step] of this.active) {
      if (step.finishedAt !== undefined && step.finishedAt + this.retention <= monotonic) {
        this.active.delete(key);
        changed.add(step.sessionID);
      } else {
        if (step.live && step.live.expiresAt <= monotonic) {
          delete step.live;
          delete step.smoothedAt;
          changed.add(step.sessionID);
        }
        if (step.observedAt !== undefined && monotonic - step.observedAt >= (step.slowQuiet ?? SLOW_WINDOW_MS)) this.resetLive(step);
      }
    }
    for (const [key, sample] of this.observed) {
      if (sample.expiresAt !== undefined && sample.expiresAt <= monotonic) {
        this.observed.delete(key);
        changed.add(sample.sessionID);
      }
    }
    return changed;
  }

  private scheduleCleanup() {
    clearTimeout(this.cleanupTimer);
    this.cleanupTimer = undefined;
    if (this.disposed) return;
    let next = Infinity;
    const monotonic = this.monotonic();
    const retain = Number.isFinite(this.retention) && this.retention >= 0;
    for (const step of this.active.values()) {
      if (retain && step.finishedAt !== undefined) next = Math.min(next, step.finishedAt + this.retention - monotonic);
      if (step.finishedAt === undefined && this.readActive && !this.synchronization) {
        next = Math.min(next, step.checkedAt + ACTIVITY_CHECK_MS - monotonic);
      }
      // Local monotonic age, never client epoch minus a remote event timestamp.
      if (step.live) next = Math.min(next, step.live.expiresAt - monotonic);
      if (step.observedAt !== undefined) next = Math.min(next, step.observedAt + (step.slowQuiet ?? SLOW_WINDOW_MS) - monotonic);
    }
    for (const sample of this.observed.values()) {
      if (retain && sample.expiresAt !== undefined) next = Math.min(next, sample.expiresAt - monotonic);
    }
    if (!Number.isFinite(next)) return;
    this.cleanupTimer = setTimeout(() => {
      this.cleanupTimer = undefined;
      for (const sessionID of this.prune()) this.publish(sessionID);
      void this.checkActivity();
      this.scheduleCleanup();
    }, Math.max(0, Math.ceil(next)));
    this.cleanupTimer.unref?.();
  }

  handle(event: PerformanceEvent): boolean {
    if (this.disposed) return false;
    for (const sessionID of this.prune()) this.publish(sessionID);
    if (event.type === "server.connected") {
      // Delivery across a connection gap cannot share a throughput window.
      for (const step of this.active.values()) {
        this.resetLive(step);
        this.publish(step.sessionID);
      }
      void this.checkActivity(true);
      this.scheduleCleanup();
      return false;
    }
    const data = (event.data && typeof event.data === "object" ? event.data : {}) as {
      assistantMessageID?: unknown;
      sessionID?: unknown;
      started?: unknown;
      delta?: unknown;
      native?: unknown;
      status?: { type?: unknown };
    };
    const sessionID = typeof data.sessionID === "string" ? data.sessionID : undefined;
    if (event.type === "session.deleted") {
      if (sessionID) this.deleteSession(sessionID);
      return false;
    }
    if (!sessionID) return false;
    if (["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted", "session.idle"].includes(event.type)
      || (event.type === "session.status" && data.status?.type === "idle")) {
      for (const step of this.active.values()) {
        if (step.sessionID !== sessionID || !finite(event.created) || event.created < step.latest) continue;
        step.latest = event.created;
        this.finish(step);
      }
      this.scheduleCleanup();
      return false;
    }
    if (event.type === "session.execution.started"
      || (event.type === "session.status" && ["busy", "retry"].includes(String(data.status?.type)))) {
      for (const step of this.active.values()) {
        if (step.sessionID !== sessionID || !finite(event.created) || event.created < step.latest) continue;
        this.touch(step, event.created);
        if (event.type === "session.status" && data.status?.type === "retry") this.breakDelivery(step, event.created);
      }
      this.scheduleCleanup();
      return false;
    }
    const messageID = typeof data.assistantMessageID === "string" ? data.assistantMessageID : undefined;
    if (!messageID) return false;
    const key = this.key(sessionID, messageID);

    if (event.type === "session.step.started") {
      if (!finite(data.started)) return false;
      const previous = this.active.get(key);
      if (previous && (data.started <= previous.started || data.started < previous.latest)) return false;
      // A session's foreground steps are serial; missing endings must not accumulate
      // forever just because the same session continues to run later steps.
      for (const step of this.active.values()) {
        if (step.sessionID !== sessionID) continue;
        if (step.started > data.started) return false;
      }
      for (const step of this.active.values()) {
        if (step.sessionID !== sessionID) continue;
        step.latest = Math.max(step.latest, data.started);
        this.finish(step);
      }
      this.active.set(key, {
        messageID, sessionID, started: data.started, bytes: 0, samples: [], events: new Set(),
        checkedAt: this.monotonic(), revision: 0, latest: Math.max(data.started, finite(event.created) ? event.created : data.started),
      });
      this.observed.delete(key);
      if (previous) this.publish(sessionID);
      this.scheduleCleanup();
      return false;
    }

    const step = this.active.get(key);
    if (!step) return false;
    if (event.type === "session.reasoning.started") {
      if (!finite(event.created) || event.created < step.started) return false;
      if (step.finishedAt !== undefined && !step.inactive) return false;
      // A summary stream is not evidence of the model's token generation speed.
      // Classify it before the first batched reasoning delta arrives.
      step.reasoning = reasoningVisibility(data.native) ?? "full";
      this.touch(step, event.created);
      this.scheduleCleanup();
      return false;
    }
    if (event.type === "session.step.first-token") {
      if (step.nativeFirst || !finite(event.created) || event.created < step.started) return false;
      if (step.streamed !== undefined && event.created > step.streamed) return false;
      if (step.finishedAt !== undefined && !step.inactive && event.created > step.latest) return false;
      // The host records this before its 100ms delta delivery buffer. It may
      // arrive after a delta or completion; replace the fallback, not its expiry.
      if (step.finishedAt === undefined || (step.inactive && event.created >= step.latest)) this.touch(step, event.created);
      step.first = event.created;
      step.nativeFirst = true;
      this.observed.set(key, {
        messageID, sessionID, started: step.started, first: event.created,
        ...(step.finishedAt !== undefined ? { expiresAt: step.finishedAt + this.retention } : {}),
      });
      this.scheduleCleanup();
      this.publish(sessionID);
      return true;
    }
    if (event.type === "session.retry.scheduled" || (event.type.startsWith("session.tool.") && event.type !== "session.tool.input.delta")) {
      if (!finite(event.created) || event.created < step.latest) return false;
      if (event.type === "session.retry.scheduled") {
        delete step.finishedAt;
        delete step.inactive;
        delete step.reconciledAt;
        delete step.streamed;
        const sample = this.observed.get(key);
        if (sample) delete sample.expiresAt;
      }
      this.touch(step, event.created);
      // Tool input can still be generated by the model. Tool execution markers
      // and retries instead break delivery continuity without ending the step.
      if (!event.type.startsWith("session.tool.input.")) this.breakDelivery(step, event.created);
      this.scheduleCleanup();
      return false;
    }
    if (event.type === "session.step.streamed") {
      if (!finite(event.created) || event.created < step.started) return false;
      if (step.streamed !== undefined && event.created <= step.streamed) return false;
      step.streamed = event.created;
      this.touch(step, event.created);
      this.scheduleCleanup();
      if (step.bytes > 0) this.publish(sessionID);
      return step.bytes > 0;
    }
    if (event.type === "session.step.ended" || event.type === "session.step.failed") {
      if (finite(event.created) && event.created < step.latest) return false;
      if (finite(event.created)) step.latest = event.created;
      this.finish(step);
      this.scheduleCleanup();
      return false;
    }
    if (event.type !== "session.text.delta" && event.type !== "session.reasoning.delta"
      && event.type !== "session.tool.input.delta") return false;
    if (typeof data.delta !== "string" || data.delta.length === 0 || !finite(event.created) || event.created < step.started) return false;
    if (step.last !== undefined && event.created < step.last) return false;
    if (event.id && step.events.has(event.id)) return false;
    if (step.finishedAt !== undefined && !step.inactive) return false;
    if (event.id) step.events.add(event.id);
    this.touch(step, event.created);
    if (step.reconciledAt !== undefined) {
      // A later delta means the snapshot did not represent the final stream.
      delete step.reconciledAt;
      const sample = this.observed.get(key);
      if (sample) delete sample.expiresAt;
      this.scheduleCleanup();
    }
    const sampleBytes = utf8.encode(data.delta).byteLength;
    // Reasoning summaries carry only intermittent provider-provided headings,
    // not generated tokens. They must not seed or advance TPS evidence, but the
    // rest of the step (TTFT, activity, retention) still observes the delivery.
    if (event.type !== "session.reasoning.delta" || step.reasoning !== "summary") {
      step.bytes += sampleBytes;
      if (step.sampleBoundary === undefined || event.created >= step.sampleBoundary) this.recordDelta(step, event.created, sampleBytes);
    }
    step.last = Math.max(step.last ?? event.created, event.created);
    if (step.first === undefined) {
      step.first = event.created;
      this.observed.set(key, { messageID, sessionID, started: step.started, first: event.created });
    }
    this.scheduleCleanup();
    this.publish(sessionID);
    return true;
  }

  reconcile(messages: Iterable<UsageMessage>, sessionIDs: Iterable<string>) {
    const sessions = new Set(sessionIDs);
    if (this.disposed) return;
    const represented = new Map<string, UsageMessage>();
    for (const message of messages) {
      if (message.type === "assistant" && (message.tokens || message.time?.streamed !== undefined
        || message.time?.completed !== undefined)) represented.set(message.id, message);
    }
    for (const step of this.active.values()) {
      if (sessions.has(step.sessionID) && represented.has(step.messageID)) {
        // streamed/tokens describe the provider boundary, not tool settlement.
        // Only completion or an authoritative inactive session permits expiry;
        // a stale pre-retry completion cannot settle newer activity.
        step.reconciledAt ??= this.monotonic();
        const completed = represented.get(step.messageID)?.time?.completed;
        if (finite(completed) && completed >= step.latest) {
          step.latest = completed;
          this.finish(step);
        }
      }
    }
    this.scheduleCleanup();
  }

  summary(messages: Iterable<UsageMessage>, sessionIDs: Iterable<string>): PerformanceSummary {
    return this.summaryPrepared(preparePerformance(messages), sessionIDs);
  }

  summaryPrepared(prepared: PreparedPerformance, sessionIDs: Iterable<string>): PerformanceSummary {
    const sessions = new Set(sessionIDs);
    const samples = [...this.observed.values()].filter(sample => sessions.has(sample.sessionID));
    const result = performanceWithObservations(prepared, samples);
    // Live throughput covers only observable deltas after the first one, over a
    // bounded sliding window. TTFT keeps the started -> first wait separately, and
    // completed provider usage still replaces this estimate via reconcile().
    let weighted = 0;
    let durationTotal = 0;
    const monotonic = this.monotonic();
    for (const step of this.active.values()) {
      if (!sessions.has(step.sessionID) || step.reconciledAt !== undefined) continue;
      if (!step.live || step.live.expiresAt <= monotonic) continue;
      weighted += step.live.tps * step.live.duration;
      durationTotal += step.live.duration;
    }
    if (durationTotal > 0) {
      result.tps = weighted / durationTotal;
      result.tpsEstimated = true;
    }
    return result;
  }
}
