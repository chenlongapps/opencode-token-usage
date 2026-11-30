import assert from "node:assert/strict";
import { test } from "node:test";
import { UsageController } from "../src/services/controller.js";
import type { UsageState } from "../src/services/controller.js";
import { ACTIVITY_CHECK_MS, PerformanceMonitor } from "../src/services/performance-monitor.js";
import { Events, FakeSource, deferred, message, page, session, until } from "./helpers.js";
import type { UsageMessage } from "../src/core/types.js";

test("repeated events coalesce and updated messages replace old totals; model switches keep each message model and resize the window", async t => {
  const source = new FakeSource(), events = new Events();
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 5);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.status === "ready");
  assert.equal(state.summary?.total, 10);
  assert.deepEqual(state.context, { used: 10, limit: 128000, percent: 10 / 128000 * 100 });
  const reads = source.reads;
  source.history.set("root", [message("a", 20)]);
  for (let i = 0; i < 20; i++) events.emit();
  await until(() => state.summary?.total === 20);
  assert.equal(source.reads, reads + 1);
  source.label = "test/expensive";
  source.context = 64_000;
  events.emit("session.model.selected");
  await until(() => state.model === "test/expensive");
  assert.equal(state.summary?.cost, 0.00004);
  assert.equal(state.summary?.costStatus, "complete");
  assert.deepEqual(state.context, { used: 20, limit: 64_000, percent: 20 / 64_000 * 100 });
  source.context = undefined;
  events.emit("session.model.selected");
  await until(() => state.context === undefined);
  assert.equal(state.summary?.total, 20);
});

test("last request stays available through unknown and unusable model context limits", async t => {
  const source = new FakeSource(), events = new Events();
  source.context = undefined;
  const reported = {
    ...message("a"),
    tokens: { input: 100, output: 20, reasoning: 10, cache: { read: 60, write: 10 } },
    time: { created: 1_000, streamed: 2_000, completed: 3_000 },
  };
  source.history.set("root", [reported]);
  let state: UsageState = { status: "loading" };
  const latest = () => state;
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 100, 2, undefined, true);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.status === "ready");
  const expected = { tokens: reported.tokens, total: 200, time: 2_000 };
  assert.deepEqual(state.details?.request, expected);
  assert.equal(state.context, undefined);
  for (const limit of [128_000, 0, -1, NaN, Infinity, -Infinity, undefined, 64_000]) {
    source.context = limit;
    source.label = `test/context-${limit}`;
    events.emit("session.model.selected");
    await until(() => state.model === source.label);
    assert.deepEqual(state.details?.request, expected, `request survives context limit ${limit}`);
    assert.equal(latest().context?.limit, limit && Number.isFinite(limit) && limit > 0 ? limit : undefined);
    assert.equal(state.summary?.total, 200);
  }
});

test("new unopened children trigger discovery; token text deltas and unrelated sessions do not", async t => {
  const source = new FakeSource(), events = new Events();
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, s => { state = s; }, 5);
  t.after(() => controller.dispose());
  controller.select("root"); await until(() => state.status === "ready");
  const reads = source.reads;
  events.emit("session.text.delta"); events.emit("session.step.ended", "unrelated");
  events.emit({ type: "session.created", data: { sessionID: "other-child", parentID: "other" } });
  events.emit({ type: "session.forked", data: { sessionID: "fork", parentID: "root" } });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(source.reads, reads);
  source.sessions.set("child", session("child", "root"));
  source.history.set("child", [message("b", 30)]);
  events.emit({ type: "session.created", data: { sessionID: "child", parentID: "root" } });
  await until(() => state.summary?.total === 40);
  source.history.set("child", [message("b", 35)]);
  events.emit("session.step.ended", "child");
  await until(() => state.summary?.total === 45);
});

test("a child update reuses other histories and a session switch discards the old tree cache", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("child", session("child", "root"));
  source.sessions.set("other", session("other"));
  source.history.set("child", [message("child-a", 4)]);
  source.history.set("other", [message("other-a", 7)]);
  const original = source.messages.bind(source);
  const reads: string[] = [];
  source.messages = async (id, cursor) => { reads.push(id); return original(id, cursor); };
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.status === "ready");
  reads.length = 0;
  source.history.set("child", [message("child-a", 9)]);
  events.emit("session.usage.updated", "child");
  await until(() => state.summary?.total === 19);
  assert.deepEqual(reads, ["child"]);
  controller.select("other");
  await until(() => state.status === "ready" && state.summary?.total === 7);
  assert.equal(state.context?.used, 7);
  assert.deepEqual(reads, ["child", "other"]);
});

test("staged revert changes viewed context without subtracting historical tree cost", async t => {
  const source = new FakeSource(), events = new Events();
  source.history.set("root", [
    { ...message("a", 20), id: "a" },
    { id: "b", type: "user" },
    { ...message("c", 40), id: "c" },
  ]);
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 100, 2, undefined, true);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.status === "ready");
  assert.equal(state.context?.used, 40);
  assert.equal(state.details?.request?.total, 40);
  const total = state.summary?.total, cost = state.summary?.cost;
  source.sessions.set("root", { ...session("root"), revert: { messageID: "b" } as NonNullable<ReturnType<typeof session>["revert"]> });
  events.emit("session.revert.staged");
  await until(() => state.context?.used === 20);
  assert.equal(state.details?.request?.total, 20);
  assert.equal(state.summary?.total, total);
  assert.equal(state.summary?.cost, cost);
  source.sessions.set("root", session("root"));
  events.emit("session.revert.cleared");
  await until(() => state.context?.used === 40);
  assert.equal(state.details?.request?.total, 40);
});

test("failed refresh retains last complete data and automatically recovers; first failure is unavailable", async t => {
  const source = new FakeSource(), events = new Events();
  source.fail = true;
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, s => { state = s; }, 2, 30);
  t.after(() => controller.dispose());
  controller.select("root"); await until(() => state.status === "unavailable");
  assert.equal({ ...state }.summary, undefined);
  source.fail = false;
  await until(() => state.status === "ready");
  source.fail = true; events.emit();
  await until(() => state.status === "stale");
  assert.equal(state.summary?.total, 10);
  assert.equal(state.context?.used, 10);
  source.fail = false; source.history.set("root", [message("a", 99)]);
  await until(() => state.status === "ready" && state.summary?.total === 99);
});

test("detailed view shares tree totals with the sidebar and retains a complete report on refresh failure", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("child", session("child", "root"));
  source.history.set("child", [{ ...message("child-a", 30), time: { created: 1_000, streamed: 2_000 } }]);
  let state: UsageState = { status: "loading" };
  const latest = () => state;
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 100, 2, undefined, true);
  t.after(() => controller.dispose());
  controller.select("child");
  await until(() => state.status === "ready");
  assert.equal(state.summary?.total, 40);
  assert.equal(state.details?.models[0]?.tokens, 40);
  assert.equal(state.details?.models[0]?.cost, state.summary?.cost);
  assert.equal(state.details?.models[0]?.appliedRates[0]?.source, "OpenCode");
  assert.equal(state.details?.models[0]?.appliedRates[0]?.calls, 2);
  assert.equal(state.details?.request?.total, 30);
  assert.equal(state.details?.request?.time, 2_000);
  assert.equal(state.context?.used, 30);

  source.fail = true;
  events.emit("session.step.ended", "child");
  await until(() => state.status === "stale");
  assert.equal(state.details?.models[0]?.tokens, 40);
  assert.equal(state.details?.models[0]?.appliedRates[0]?.calls, 2);
  assert.equal(state.details?.request?.total, 30);
  assert.equal(state.details?.request?.time, 2_000);
  source.fail = false;
  source.history.set("child", [message("child-a", 50)]);
  await until(() => state.status === "ready" && state.summary?.total === 60);
  assert.equal(state.details?.models[0]?.tokens, 60);
  controller.select("root");
  assert.equal(state.status, "loading");
  assert.equal(state.details, undefined);
  await until(() => state.status === "ready");
  assert.equal(latest().details?.request?.total, 10);
  assert.equal(latest().details?.request?.time, undefined);
});

test("missing or failed request-source estimation does not turn measured usage into a read failure", async t => {
  const source = new FakeSource(), events = new Events();
  source.context = undefined;
  source.history.set("root", [
    { ...message("a"), time: { created: 1_000, streamed: 2_000 } },
    { id: "pending", type: "assistant", time: { created: 4_000 } },
  ]);
  source.composition = async () => ({
    capturedAt: 4_000, model: "test/model",
    tokens: { Messages: 20, "System Tools": 10, "System Prompt": 10, Skills: 0, "MCP Tools": 0, Other: 0 },
  });
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 100, 2, undefined, true);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.details?.sources?.capturedAt === 4_000);
  assert.equal(state.summary?.total, 10);
  assert.equal(state.details?.request?.time, 2_000, "a newer assembled request does not date older reported tokens");
  assert.equal(state.details?.request?.total, 10);
  source.composition = async () => { throw new Error("RPC unavailable"); };
  events.emit();
  await until(() => state.status === "ready" && state.details?.sources === undefined);
  assert.equal(state.summary?.total, 10);
  assert.equal(state.context, undefined);
  assert.equal(state.details?.request?.time, 2_000);
  assert.equal(state.details?.request?.total, 10);
});

test("slow source RPC does not block measured usage or overwrite a different session", async t => {
  const source = new FakeSource(), events = new Events();
  source.history.set("root", [{ ...message("a"), time: { created: 100 } }]);
  const slow = deferred<NonNullable<UsageState["details"]>["sources"]>();
  source.sessions.set("other", session("other"));
  source.history.set("other", [{ ...message("other-a", 7), time: { created: 200 } }]);
  source.composition = async selected => selected.id === "root" ? slow.promise : {
    capturedAt: 2_000, model: "test/other",
    tokens: { Messages: 7, "System Tools": 0, "System Prompt": 0, Skills: 0, "MCP Tools": 0, Other: 0 },
  };
  let state: UsageState = { status: "loading" };
  const latest = () => state;
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 100, 2, undefined, true);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.status === "ready" && state.summary?.total === 10);
  assert.equal(state.details?.sources, undefined);
  assert.equal(state.details?.request?.time, 100);
  controller.select("other");
  await until(() => state.details?.sources?.capturedAt === 2_000);
  slow.resolve({
    capturedAt: 1_000, model: "test/model",
    tokens: { Messages: 10, "System Tools": 0, "System Prompt": 0, Skills: 0, "MCP Tools": 0, Other: 0 },
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(state.summary?.total, 7);
  assert.equal(latest().details?.sources?.capturedAt, 2_000);
  assert.equal(latest().details?.request?.time, 200);
  assert.equal(latest().details?.request?.total, 7);
});

test("switching sessions discards old responses even if the source ignores cancellation; dispose unsubscribes", async () => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("other", session("other"));
  const slow = deferred<UsageMessage[]>();
  source.messages = async id => page(id === "root" ? await slow.promise : [message("other-a", 7)]);
  let state: UsageState = { status: "loading" };
  let publications = 0;
  const controller = new UsageController(source, events.subscribe, s => { state = s; publications++; }, 2);
  controller.select("root"); controller.select("other");
  await until(() => state.status === "ready");
  assert.equal(state.summary?.total, 7);
  slow.resolve([message("old", 999)]);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(state.summary?.total, 7);
  controller.dispose();
  const before = publications;
  events.emit(); controller.select("root"); controller.refresh();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(publications, before);
  assert.equal(events.listeners.size, 0);
});

test("events arriving during a fetch schedule one subsequent refresh", async t => {
  const source = new FakeSource(), events = new Events();
  const slow = deferred<UsageMessage[]>();
  let fetches = 0;
  source.messages = async () => page(++fetches === 1 ? await slow.promise : [message("a", 22)]);
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, s => { state = s; }, 2);
  t.after(() => controller.dispose());
  controller.select("root"); await until(() => fetches === 1);
  events.emit(); events.emit(); slow.resolve([message("a", 1)]);
  await until(() => state.summary?.total === 22);
  assert.equal(fetches, 2);
});

test("stream deltas publish estimated TPS and TTFT without source reads, then completion converges to exact TPS", async t => {
  const source = new FakeSource(), events = new Events();
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.status === "ready");
  const reads = source.reads;

  events.emit({ type: "session.step.started", id: "start", created: 1_000, data: {
    assistantMessageID: "live", sessionID: "root", started: 1_000,
  } });
  events.emit({ type: "session.text.delta", id: "delta-1", created: 1_500, data: {
    assistantMessageID: "live", sessionID: "root", delta: "a".repeat(80),
  } });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(state.performance?.tpsEstimated, undefined, "one delta is not a rate yet");
  assert.equal(state.performance?.ttft, 500);
  events.emit({ type: "session.text.delta", id: "delta-mid", created: 1_750, data: {
    assistantMessageID: "live", sessionID: "root", delta: "abcd",
  } });
  events.emit({ type: "session.text.delta", id: "delta-2", created: 2_000, data: {
    assistantMessageID: "live", sessionID: "root", delta: "efgh",
  } });
  await until(() => state.performance?.tpsEstimated === true);
  assert.deepEqual(state.performance, { tps: 4, tpsEstimated: true, ttft: 500 });
  assert.equal(source.reads, reads);

  source.history.set("root", [message("a"), {
    id: "live", type: "assistant", time: { created: 1_000, firstToken: 1_500, streamed: 2_000 },
    content: [{ type: "reasoning", text: "thinking", native: { reasoningField: "reasoning_content" } },
      { type: "text", text: "abcdefgh" }], tokens: { output: 20, reasoning: 10 },
  }]);
  events.emit({ type: "session.step.ended", id: "end", created: 2_100, data: {
    assistantMessageID: "live", sessionID: "root",
  } });
  await until(() => state.summary?.total === 40 && state.performance?.tpsEstimated !== true);
  assert.equal(state.performance?.tps, 60);
  assert.equal(state.performance?.ttft, 500);
});

test("opening a detailed view shares live TPS without advancing the sidebar's smoothing", async t => {
  const source = new FakeSource(), events = new Events();
  const performance = new PerformanceMonitor(events.subscribe);
  let sidebarState: UsageState = { status: "loading" };
  const sidebar = new UsageController(source, events.subscribe, value => { sidebarState = value; }, 2, 3_000, 2, performance);
  t.after(() => { sidebar.dispose(); performance.dispose(); });
  sidebar.select("root");
  await until(() => sidebarState.status === "ready");

  events.emit({ type: "session.step.started", id: "start", created: 1_000, data: {
    assistantMessageID: "live", sessionID: "root", started: 1_000,
  } });
  for (const created of [1_000, 1_250, 2_000]) {
    events.emit({ type: "session.text.delta", id: `delta-${created}`, created, data: {
      assistantMessageID: "live", sessionID: "root", delta: "a".repeat(created === 1_000 ? 40 : 20),
    } });
  }
  await until(() => sidebarState.performance?.tps === 10);
  events.emit({ type: "session.text.delta", id: "third", created: 2_500, data: {
    assistantMessageID: "live", sessionID: "root", delta: "a".repeat(400),
  } });
  await until(() => sidebarState.performance?.tps !== 10);
  const eased = 10 * 0.65 + (110 / 1.5) * 0.35;
  assert.deepEqual(sidebarState.performance, { tps: eased, tpsEstimated: true, ttft: 0 });

  let dialogState: UsageState = { status: "loading" };
  const dialog = new UsageController(source, events.subscribe, value => { dialogState = value; }, 2, 3_000, 5, performance, true);
  t.after(() => dialog.dispose());
  dialog.select("root");
  await until(() => dialogState.status === "ready");
  assert.deepEqual(dialogState.performance, sidebarState.performance);

  const reads = source.reads;
  events.emit({ type: "session.text.delta", id: "fourth", created: 3_000, data: {
    assistantMessageID: "live", sessionID: "root", delta: "a".repeat(160),
  } });
  await until(() => sidebarState.performance?.tps !== eased && dialogState.performance?.tps !== eased);
  assert.deepEqual(sidebarState.performance, { tps: eased * 0.65 + 75 * 0.35, tpsEstimated: true, ttft: 0 });
  assert.deepEqual(dialogState.performance, sidebarState.performance);
  assert.equal(source.reads, reads);

  const previous = dialogState;
  dialog.refresh();
  await until(() => dialogState !== previous);
  assert.deepEqual(dialogState.performance, sidebarState.performance);
});

test("shared views reject startup bursts and remove quiet live TPS without history reads", async t => {
  const source = new FakeSource(), events = new Events();
  source.history.set("root", [{ ...message("completed"), time: { created: 0, streamed: 1_000 }, tokens: { output: 30 } }]);
  let mono = 0;
  const performance = new PerformanceMonitor(events.subscribe, { monotonic: () => mono });
  let sidebarState: UsageState = { status: "loading" }, dialogState: UsageState = { status: "loading" };
  const sidebar = new UsageController(source, events.subscribe, state => { sidebarState = state; }, 2, 3_000, 2, performance);
  const dialog = new UsageController(source, events.subscribe, state => { dialogState = state; }, 2, 3_000, 2, performance, true);
  t.after(() => { sidebar.dispose(); dialog.dispose(); performance.dispose(); });
  sidebar.select("root"); dialog.select("root");
  await until(() => sidebarState.status === "ready" && dialogState.status === "ready");
  const reads = source.reads;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  events.emit({ type: "session.step.started", data: { sessionID: "root", assistantMessageID: "a", started: 1_000 } });
  for (const created of [1_500, 1_510]) events.emit({ type: "session.reasoning.delta", id: `${created}`, created,
    data: { sessionID: "root", assistantMessageID: "a", delta: "a".repeat(400) } });
  t.mock.timers.tick(2);
  assert.deepEqual(sidebarState.performance, { tps: 30, ttft: 500 }, "insufficient live samples retain completed history");
  events.emit({ type: "session.text.delta", id: "text-mid", created: 1_760,
    data: { sessionID: "root", assistantMessageID: "a", delta: "a".repeat(20) } });
  events.emit({ type: "session.text.delta", id: "text", created: 2_010,
    data: { sessionID: "root", assistantMessageID: "a", delta: "a".repeat(20) } });
  t.mock.timers.tick(2);
  assert.deepEqual(sidebarState.performance, { tps: 20, tpsEstimated: true, ttft: 500 });
  assert.deepEqual(dialogState.performance, sidebarState.performance);
  mono = 2_000;
  t.mock.timers.tick(2_000);
  t.mock.timers.tick(2);
  assert.deepEqual(sidebarState.performance, { tps: 30, ttft: 500 });
  assert.deepEqual(dialogState.performance, sidebarState.performance);
  assert.equal(source.reads, reads, "expiry updates only the prepared in-memory performance baseline");
});

test("shared views retain historical TPS below 20 estimated tokens and become ready without source reads", async t => {
  const source = new FakeSource(), events = new Events();
  source.history.set("root", [{ ...message("completed"), time: { created: 0, streamed: 1_000 }, tokens: { output: 30 } }]);
  const performance = new PerformanceMonitor(events.subscribe);
  let sidebarState: UsageState = { status: "loading" }, dialogState: UsageState = { status: "loading" };
  const sidebar = new UsageController(source, events.subscribe, state => { sidebarState = state; }, 2, 3_000, 2, performance);
  const dialog = new UsageController(source, events.subscribe, state => { dialogState = state; }, 2, 3_000, 2, performance, true);
  t.after(() => { sidebar.dispose(); dialog.dispose(); performance.dispose(); });
  sidebar.select("root"); dialog.select("root");
  await until(() => sidebarState.status === "ready" && dialogState.status === "ready");
  const reads = source.reads;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  events.emit({ type: "session.step.started", data: { sessionID: "root", assistantMessageID: "a", started: 0 } });
  for (const created of [500, 750, 1_000]) events.emit({ type: "session.text.delta", id: `${created}`, created,
    data: { sessionID: "root", assistantMessageID: "a", delta: "a".repeat(created === 500 ? 77 : 1) } });
  t.mock.timers.tick(2);
  assert.deepEqual(sidebarState.performance, { tps: 30, ttft: 500 }, "three batches and 500 ms alone are insufficient");
  assert.deepEqual(dialogState.performance, sidebarState.performance);
  events.emit({ type: "session.text.delta", id: "ready", created: 1_100,
    data: { sessionID: "root", assistantMessageID: "a", delta: "a" } });
  t.mock.timers.tick(2);
  assert.deepEqual(sidebarState.performance, { tps: 1.25, tpsEstimated: true, ttft: 500 });
  assert.deepEqual(dialogState.performance, sidebarState.performance);
  assert.equal(source.reads, reads);
});

test("shared views receive and expire slow TPS without reading history", async t => {
  const source = new FakeSource(), events = new Events();
  source.history.set("root", [{ ...message("completed"), time: { created: 0, streamed: 1_000 }, tokens: { output: 30 } }]);
  let mono = 0;
  const performance = new PerformanceMonitor(events.subscribe, { monotonic: () => mono });
  let sidebar: UsageState = { status: "loading" }, dialog: UsageState = { status: "loading" };
  const views = [new UsageController(source, events.subscribe, state => { sidebar = state; }, 2, 3_000, 2, performance),
    new UsageController(source, events.subscribe, state => { dialog = state; }, 2, 3_000, 2, performance, true)];
  t.after(() => { for (const view of views) view.dispose(); performance.dispose(); });
  for (const view of views) view.select("root");
  await until(() => sidebar.status === "ready" && dialog.status === "ready");
  const reads = source.reads;

  t.mock.timers.enable({ apis: ["setTimeout"] });
  const advance = (ms: number) => { mono += ms; t.mock.timers.tick(ms); };
  const started = 1_800_000_000_000;
  const step = { assistantMessageID: "a", sessionID: "root" };
  events.emit({ type: "session.step.started", created: started, data: { ...step, started } });
  for (let i = 0; i < 3; i++) {
    if (i > 0) advance(2_998);
    events.emit({ type: "session.text.delta", id: `slow-${i}`, created: started + mono, data: { ...step, delta: "abcd" } });
    advance(2);
  }
  assert.deepEqual(sidebar.performance, { tps: 1 / 3, tpsEstimated: true, ttft: 0 });
  assert.deepEqual(dialog.performance, sidebar.performance);
  advance(8_998);
  advance(2);
  assert.deepEqual(sidebar.performance, { tps: 30, ttft: 0 });
  assert.deepEqual(dialog.performance, sidebar.performance);
  assert.equal(source.reads, reads);
});

test("a shared monitor restores a stream captured before switching to its session tree", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("other", session("other"));
  source.history.set("other", [message("other-a", 7)]);
  const performance = new PerformanceMonitor(events.subscribe);
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2, performance);
  t.after(() => { controller.dispose(); performance.dispose(); });

  controller.select("root");
  await until(() => state.status === "ready");
  events.emit({ type: "session.step.started", id: "other-start", created: 1_000, data: {
    assistantMessageID: "other-live", sessionID: "other", started: 1_000,
  } });
  events.emit({ type: "session.text.delta", id: "other-delta-1", created: 1_500, data: {
    assistantMessageID: "other-live", sessionID: "other", delta: "a".repeat(80),
  } });
  events.emit({ type: "session.text.delta", id: "other-delta-mid", created: 1_750, data: {
    assistantMessageID: "other-live", sessionID: "other", delta: "abcdefgh",
  } });
  events.emit({ type: "session.text.delta", id: "other-delta-2", created: 2_000, data: {
    assistantMessageID: "other-live", sessionID: "other", delta: "ijklmnop",
  } });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(state.performance?.tpsEstimated, undefined, "another tree does not update the current panel");

  controller.select("other");
  await until(() => state.status === "ready" && state.summary?.total === 7);
  assert.deepEqual(state.performance, { tps: 8, tpsEstimated: true, ttft: 500 });

  controller.select("root");
  await until(() => state.status === "ready" && state.summary?.total === 10);
  events.emit({ type: "session.text.delta", id: "other-delta-3", created: 2_500, data: {
    assistantMessageID: "other-live", sessionID: "other", delta: "abcdefgh",
  } });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(state.performance?.tpsEstimated, undefined);

  controller.select("other");
  await until(() => state.status === "ready" && state.summary?.total === 7);
  // The initial batch is the baseline; 16 + 8 subsequent bytes over 1 s.
  assert.deepEqual(state.performance, { tps: 8 * 0.65 + 6 * 0.35, tpsEstimated: true, ttft: 500 });
});

test("a rebuilt controller recovers shared stream state and a new child joins the current tree immediately", async t => {
  const source = new FakeSource(), events = new Events();
  const performance = new PerformanceMonitor(events.subscribe);
  let firstState: UsageState = { status: "loading" };
  const first = new UsageController(source, events.subscribe, value => { firstState = value; }, 2, 3_000, 2, performance);
  first.select("root");
  await until(() => firstState.status === "ready");
  events.emit({ type: "session.step.started", id: "root-start", created: 1_000, data: {
    assistantMessageID: "root-live", sessionID: "root", started: 1_000,
  } });
  events.emit({ type: "session.text.delta", id: "root-delta-1", created: 1_250, data: {
    assistantMessageID: "root-live", sessionID: "root", delta: "a".repeat(80),
  } });
  events.emit({ type: "session.text.delta", id: "root-delta-mid", created: 1_500, data: {
    assistantMessageID: "root-live", sessionID: "root", delta: "ab",
  } });
  events.emit({ type: "session.text.delta", id: "root-delta-2", created: 1_750, data: {
    assistantMessageID: "root-live", sessionID: "root", delta: "cd",
  } });
  await until(() => firstState.performance?.tpsEstimated === true);
  first.dispose();

  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2, performance);
  t.after(() => { controller.dispose(); performance.dispose(); });
  controller.select("root");
  await until(() => state.status === "ready");
  assert.deepEqual(state.performance, { tps: 2, tpsEstimated: true, ttft: 250 });

  source.sessions.set("child", session("child", "root"));
  source.history.set("child", []);
  events.emit({ type: "session.created", data: { sessionID: "child", parentID: "root" } });
  events.emit({ type: "session.step.started", id: "child-start", created: 2_000, data: {
    assistantMessageID: "child-live", sessionID: "child", started: 2_000,
  } });
  events.emit({ type: "session.text.delta", id: "child-delta-1", created: 2_500, data: {
    assistantMessageID: "child-live", sessionID: "child", delta: "a".repeat(80),
  } });
  events.emit({ type: "session.text.delta", id: "child-delta-mid", created: 2_750, data: {
    assistantMessageID: "child-live", sessionID: "child", delta: "abcd",
  } });
  events.emit({ type: "session.text.delta", id: "child-delta-2", created: 3_000, data: {
    assistantMessageID: "child-live", sessionID: "child", delta: "efgh",
  } });
  await until(() => state.performance?.ttft === 375);
  // Root: 4 / 4 / 0.5 = 2; child: 8 / 4 / 0.5 = 4; tree average = 3.
  assert.deepEqual(state.performance, { tps: 3, tpsEstimated: true, ttft: 375 });
});

test("a shared monitor reclaims an offscreen stream after every view closes and reopening cannot restore stale TTFT", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("other", session("other"));
  source.history.set("other", [message("other-history", 7)]);
  let mono = 0, activityReads = 0;
  const performance = new PerformanceMonitor(events.subscribe, {
    retention: 100, monotonic: () => mono, active: async () => { activityReads++; return new Set(); },
  });
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2, performance);
  t.after(() => { controller.dispose(); performance.dispose(); });
  controller.select("root");
  await until(() => state.status === "ready");
  const reads = source.reads;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  events.emit({ type: "session.step.started", created: 1_000, data: { sessionID: "other", assistantMessageID: "lost", started: 1_000 } });
  events.emit({ type: "session.text.delta", created: 1_250, data: { sessionID: "other", assistantMessageID: "lost", delta: "abcd" } });
  controller.dispose();
  mono = ACTIVITY_CHECK_MS;
  t.mock.timers.tick(ACTIVITY_CHECK_MS);
  await new Promise<void>(resolve => setImmediate(resolve));
  mono += 100;
  t.mock.timers.tick(100);
  assert.equal(activityReads, 1);
  assert.equal(source.reads, reads, "orphan reclamation never reads offscreen history");
  t.mock.timers.reset();
  const reopened = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2, performance);
  t.after(() => reopened.dispose());
  reopened.select("other");
  await until(() => state.status === "ready" && state.summary?.total === 7);
  assert.deepEqual(state.performance, {});
});

test("controller-owned performance monitor uses the source's reconnect activity reconciliation", async t => {
  const source = new FakeSource(), events = new Events();
  let activityReads = 0;
  source.active = async () => { activityReads++; return new Set(); };
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.status === "ready");
  events.emit({ type: "session.step.started", created: 1_000, data: { sessionID: "offscreen", assistantMessageID: "lost", started: 1_000 } });
  events.emit({ type: "session.text.delta", created: 1_250, data: { sessionID: "offscreen", assistantMessageID: "lost", delta: "abcd" } });
  const reads = source.reads;
  events.emit({ type: "server.connected", data: {} });
  await until(() => activityReads === 1 && source.reads > reads);
  assert.equal(state.summary?.total, 10);
  assert.deepEqual(state.performance, {});
});

const turn = (id: string, created: number, completed: number, tokens = 10): UsageMessage[] => [
  { id: `${id}-u`, type: "user", time: { created } },
  { ...message(`${id}-a`, tokens), finish: "stop", time: { created: created + 100, completed } },
  { id: `${id}-idle`, type: "idle", time: { created: completed + 100 } },
];

test("native runtime stays local to the viewed session while tokens stay tree-wide and sidebar/dialog agree", async t => {
  const source = new FakeSource(), events = new Events();
  source.history.set("root", turn("root", 1_000, 11_000));
  source.sessions.set("child", session("child", "root"));
  source.history.set("child", turn("child", 2_000, 5_000, 30));
  let state: UsageState = { status: "loading" }, dialogState: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2);
  const dialog = new UsageController(source, events.subscribe, value => { dialogState = value; }, 2, 3_000, 2, undefined, true);
  t.after(() => { controller.dispose(); dialog.dispose(); });
  controller.select("root");
  dialog.select("root");
  await until(() => state.status === "ready" && dialogState.status === "ready" && state.runtime?.milliseconds === 10_000);
  assert.equal(state.summary?.total, 40);
  assert.deepEqual(dialogState.runtime, state.runtime);
  controller.select("child");
  assert.equal(state.runtime?.milliseconds, undefined, "the old session's time is cleared immediately");
  await until(() => state.status === "ready" && state.runtime?.milliseconds === 3_000);
  assert.equal(state.summary?.total, 40);
  assert.equal(dialogState.runtime?.milliseconds, 10_000);
  controller.select("root");
  await until(() => state.status === "ready" && state.runtime?.milliseconds === 10_000);
  source.history.set("child", [...turn("child", 2_000, 5_000, 30), ...turn("child-next", 20_000, 25_000, 20)]);
  events.emit("session.execution.succeeded", "child");
  await until(() => state.summary?.total === 60 && dialogState.summary?.total === 60);
  assert.equal(state.runtime?.milliseconds, 10_000, "a child's later response doesn't add to the parent's time");
  assert.deepEqual(dialogState.runtime, state.runtime);
});

test("native runtime refreshes with completed responses, without per-second reads, and survives a rebuilt controller", async t => {
  const source = new FakeSource(), events = new Events();
  source.history.set("root", turn("first", 1_000, 4_000));
  source.composition = async () => ({
    capturedAt: 1234, model: "test/model",
    tokens: { Messages: 10, "System Tools": 0, "System Prompt": 0, Skills: 0, "MCP Tools": 0, Other: 0 },
  });
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2, undefined, true);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.runtime?.milliseconds === 3_000 && state.details?.sources?.capturedAt === 1234);
  const reads = source.reads;
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(source.reads, reads);
  assert.equal(state.runtime?.milliseconds, 3_000);
  assert.equal(state.details?.sources?.capturedAt, 1234);
  source.history.set("root", [...turn("first", 1_000, 4_000), ...turn("second", 10_000, 15_000, 20)]);
  events.emit();
  await until(() => state.summary?.total === 30 && state.runtime?.milliseconds === 8_000);
  controller.dispose();
  const rebuilt = new UsageController(source, events.subscribe, value => { state = value; }, 2);
  t.after(() => rebuilt.dispose());
  rebuilt.select("root");
  await until(() => state.runtime?.milliseconds === 8_000);
});

test("missing historical timestamps don't fabricate zero or block measured tokens; failures retain runtime as stale", async t => {
  const source = new FakeSource(), events = new Events();
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 10);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.status === "ready");
  assert.equal(state.summary?.total, 10);
  assert.deepEqual(state.runtime, { status: "unavailable" });
  source.history.set("root", turn("first", 1_000, 4_000));
  events.emit();
  await until(() => state.runtime?.milliseconds === 3_000);
  source.fail = true;
  events.emit();
  await until(() => state.status === "stale");
  assert.deepEqual(state.runtime, { status: "stale", milliseconds: 3_000 });
  source.fail = false;
  await until(() => state.status === "ready");
  assert.deepEqual(state.runtime, { status: "ready", milliseconds: 3_000 });
});

test("late snapshot results cannot leak another session's native runtime after switching", async t => {
  const source = new FakeSource(), events = new Events();
  source.history.set("root", turn("first", 1_000, 4_000));
  source.sessions.set("other", session("other"));
  source.history.set("other", turn("other", 10_000, 18_000, 7));
  const gate = deferred<void>(), original = source.messages.bind(source);
  let rootReadStarted = false;
  source.messages = async (sessionID, cursor) => {
    if (sessionID === "root") { rootReadStarted = true; await gate.promise; }
    return original(sessionID, cursor);
  };
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => rootReadStarted);
  controller.select("other");
  await until(() => state.status === "ready" && state.runtime?.milliseconds === 8_000);
  gate.resolve();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(state.summary?.total, 7);
  assert.equal(state.runtime?.milliseconds, 8_000);
});

test("fork and staged/committed revert runtime follows own retained history, independently of context cutoff", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("root", { ...session("root"), fork: { sessionID: "original", boundary: { type: "through", messageID: "original-a" } } });
  const inherited = turn("copy", 1_000, 9_000).map((message, index) => ({ ...message, id: `${message.id}_${index}` }));
  source.history.set("root", [...inherited, ...turn("own1", 10_000, 13_000), ...turn("own2", 20_000, 24_000, 20)]);
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2);
  t.after(() => controller.dispose());
  controller.select("root");
  await until(() => state.runtime?.milliseconds === 7_000);
  source.sessions.set("root", { ...source.sessions.get("root")!, revert: { messageID: "own2-u", files: [] } });
  events.emit("session.revert.staged");
  await until(() => state.context?.used === 10);
  assert.equal(state.runtime?.milliseconds, 7_000, "a staged context cutoff doesn't delete retained turns");
  source.history.set("root", [...inherited, ...turn("own1", 10_000, 13_000)]);
  events.emit("session.revert.committed");
  await until(() => state.runtime?.milliseconds === 3_000);
});
