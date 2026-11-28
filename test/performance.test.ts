import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { estimatedLiveTps, historicalPerformance, preparePerformance, smoothLiveTps } from "../src/core/performance.js";
import { PerformanceMonitor } from "../src/services/performance-monitor.js";
import type { PerformanceEvent } from "../src/services/performance-monitor.js";
import type { UsageMessage } from "../src/core/types.js";

const event = (type: string, id: string, created: number, data: Record<string, unknown>): PerformanceEvent => ({
  type, id, created, data,
});

const text = (bytes: number) => "a".repeat(bytes);

function delivery(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const epoch = 1_800_000_000_000;
  let now = 0, sequence = 0;
  const monitor = new PerformanceMonitor(undefined, { monotonic: () => now });
  t.after(() => monitor.dispose());
  return {
    monitor,
    advance(ms: number) { now += ms; t.mock.timers.tick(ms); },
    start(sessionID = "root") {
      monitor.handle(event("session.step.started", `start-${sessionID}`, epoch + now,
        { assistantMessageID: sessionID, sessionID, started: epoch + now }));
    },
    delta(delta: string, { type = "session.text.delta", sessionID = "root", offset = 0, id = `delta-${sequence++}` } = {}) {
      return monitor.handle(event(type, id, epoch + now + offset, { assistantMessageID: sessionID, sessionID, delta }));
    },
    summary(...sessions: string[]) { return monitor.summary([], sessions.length ? sessions : ["root"]); },
  };
}

test("three one-token deliveries 3 seconds apart yield live TPS until the adaptive deadline", t => {
  const f = delivery(t);
  const history: UsageMessage[] = [{ id: "completed", type: "assistant", time: { created: 0, streamed: 1_000 }, tokens: { output: 30 } }];
  const changes: string[] = [];
  f.monitor.listen(sessionID => changes.push(sessionID));
  f.start();
  f.advance(1_000);
  f.delta("abcd");
  f.advance(3_000);
  f.delta("abcd");
  assert.deepEqual(f.monitor.summary(history, ["root"]), { tps: 30, tpsEstimated: true, ttft: 1_000 });
  f.advance(3_000);
  f.delta("abcd");
  const live = { tps: 1 / 3, tpsEstimated: true, ttft: 1_000 };
  assert.deepEqual(f.summary(), live, "the first of three batches is a baseline, not measured throughput");
  f.advance(3_000);
  f.delta("abcd");
  f.advance(8_999);
  for (let i = 0; i < 20; i++) assert.deepEqual(f.summary(), live);
  const before = changes.length;
  f.advance(1);
  assert.deepEqual(changes.slice(before), ["root"]);
  assert.deepEqual(f.monitor.summary(history, ["root"]), { tps: 30, tpsEstimated: true, ttft: 1_000 });
  assert.deepEqual(f.summary(), { ttft: 1_000 });
  assert.equal(f.monitor["cleanupTimer"], undefined, "expiry doesn't start a recurrent timer");
  f.delta("abcd");
  f.advance(3_000);
  f.delta("abcd");
  assert.deepEqual(f.summary(), { ttft: 1_000 }, "expired samples cannot seed a new estimate");
  f.advance(3_000);
  f.delta("abcd");
  assert.deepEqual(f.summary(), live, "quiet expiry is not a step ending");
});

test("a dense under-threshold stream does not become slow just by lasting 3 seconds", t => {
  const f = delivery(t);
  f.start();
  for (let i = 0; i <= 20; i++) {
    f.delta("a");
    f.advance(200);
  }
  assert.deepEqual(f.summary(), { ttft: 0 });
});

test("acceleration replaces the slow average with unsmoothed fast TPS, then preserves the two-second EWMA window", t => {
  const f = delivery(t);
  f.start();
  f.delta("abcd");
  f.advance(3_000);
  f.delta("abcd");
  f.advance(3_000);
  f.delta("abcd");
  assert.equal(f.summary().tps, 1 / 3);
  f.advance(250);
  f.delta(text(40));
  f.advance(250);
  f.delta(text(40));
  assert.equal(f.summary().tps, 40, "fast mode doesn't inherit the slow average");
  for (let i = 0; i < 3; i++) {
    f.advance(500);
    f.delta(text(80));
    assert.equal(f.summary().tps, 40);
  }
  f.advance(250);
  f.delta(text(120));
  // Only the newest 2 seconds count: 40 + 80 + 80 + 80 + 120 bytes after the new baseline.
  assert.equal(f.summary().tps, smoothLiveTps(40, 100 / 2, 250));
});

test("after fast output stalls, slow readiness uses fresh delivery rather than old fast bytes", t => {
  const f = delivery(t);
  f.start();
  f.delta(text(80));
  f.advance(250);
  f.delta(text(80));
  f.advance(250);
  f.delta(text(80));
  assert.equal(f.summary().tps, 80);
  f.advance(2_000);
  assert.equal(f.summary().tps, undefined, "the fast rate has a short deadline even if samples are retained");
  f.advance(1_000);
  f.delta("abcd");
  assert.equal(f.summary().tps, undefined, "one sparse interval doesn't show a slow or stale fast rate");
  f.advance(3_000);
  f.delta("abcd");
  assert.equal(f.summary().tps, 1 / 3);
});

test("the recent cadence tolerates an irregular delivery without extending the deadline to match the outlier", t => {
  const f = delivery(t);
  f.start();
  for (const gap of [0, 3_000, 3_000, 7_000]) {
    f.advance(gap);
    f.delta("abcd");
  }
  assert.equal(f.summary().tps, 3 / 13);
  f.advance(8_999);
  assert.equal(f.summary().tps, 3 / 13);
  f.advance(1);
  assert.equal(f.summary().tps, undefined, "recent median is 3s, not the latest 7s interval");
});

for (const stalledClock of ["arrival", "server"]) {
  test(`a long ${stalledClock} gap resets sparse continuity without resetting the step`, t => {
    const f = delivery(t);
    f.start();
    for (const gap of [0, 3_000, 3_000]) {
      f.advance(gap);
      f.delta("abcd");
    }
    assert.equal(f.summary().tps, 1 / 3);
    f.advance(stalledClock === "arrival" ? 10_000 : 3_000);
    const offset = stalledClock === "arrival" ? -7_000 : 7_000;
    f.delta("abcd", { offset });
    f.advance(3_000);
    f.delta("abcd", { offset });
    assert.deepEqual(f.summary(), { ttft: 0 }, "two fresh batches must not use a pre-stall baseline");
    f.advance(3_000);
    f.delta("abcd", { offset });
    assert.equal(f.summary().tps, 1 / 3);
  });
}

test("the slow estimator rejects an isolated network-like pause followed by one large burst", t => {
  const f = delivery(t);
  f.start();
  f.delta("abcd");
  f.advance(500);
  f.delta("abcd");
  f.advance(8_000);
  f.delta(text(40_000));
  f.advance(50);
  f.delta(text(40_000));
  assert.deepEqual(f.summary(), { ttft: 0 }, "a long gap and fragments of one burst are not independent slow samples");
  f.advance(1_000);
  f.delta("abcd");
  assert.deepEqual(f.summary(), { ttft: 0 }, "a shorter new interval cannot make the old pause valid");
});

test("one large batch in a slow stream becomes a new baseline rather than a long-lived spike", t => {
  const f = delivery(t);
  f.start();
  for (const gap of [0, 3_000, 3_000]) {
    f.advance(gap);
    f.delta("abcd");
  }
  assert.equal(f.summary().tps, 1 / 3);
  f.advance(3_000);
  f.delta(text(40_000));
  assert.equal(f.summary().tps, undefined);
  f.advance(3_000);
  f.delta("abcd");
  assert.equal(f.summary().tps, undefined);
  f.advance(3_000);
  f.delta("abcd");
  assert.equal(f.summary().tps, 1 / 3, "after the burst, two new deliveries restore the slow rate");
});

test("slow expiry honors its 6-second floor, 30-second ceiling and separate 30-second sample span", t => {
  const f = delivery(t);
  f.start("floor");
  f.delta("abcd", { sessionID: "floor" });
  for (let i = 0; i < 2; i++) {
    f.advance(1_500);
    f.delta("abcd", { sessionID: "floor" });
  }
  f.advance(5_999);
  assert.equal(f.summary("floor").tps, 2 / 3);
  f.advance(1);
  assert.equal(f.summary("floor").tps, undefined);
  for (const [sessionID, gap] of [["ceiling", 15_000], ["too-sparse", 15_001]] as const) {
    f.start(sessionID);
    f.delta("abcd", { sessionID });
    for (let i = 0; i < 2; i++) {
      f.advance(gap);
      f.delta("abcd", { sessionID });
    }
    if (sessionID === "too-sparse") {
      assert.deepEqual(f.summary(sessionID), { ttft: 0 });
      continue;
    }
    f.advance(29_999);
    assert.equal(f.summary(sessionID).tps, 2 / 30);
    f.advance(1);
    assert.equal(f.summary(sessionID).tps, undefined);
  }
});

test("slow readiness uses window-local UTF-8 bytes and ignores duplicate, late and empty deltas", t => {
  const f = delivery(t);
  f.start();
  f.delta("😀");
  f.advance(3_000);
  f.delta("中文", { type: "session.reasoning.delta", id: "zh" });
  f.advance(3_000);
  f.delta("a");
  assert.equal(f.delta(text(80), { id: "zh" }), false);
  assert.equal(f.delta(text(80), { offset: -1 }), false);
  assert.equal(f.delta(""), false);
  assert.equal(f.summary().tps, undefined, "4 + 6 + 1 bytes aren't enough");
  f.delta("b"); // Same merged batch, reaches exactly 12 bytes.
  assert.equal(f.summary().tps, 2 / 6);
  f.advance(3_000);
  f.delta('{"a":1}', { type: "session.tool.input.delta" });
  assert.equal(f.summary().tps, (15 / 4) / 9);
});

test("concurrent slow and fast subagents don't pool readiness or double-count the tree", t => {
  const f = delivery(t);
  f.start("slow");
  f.start("fast");
  f.delta("abcd", { sessionID: "slow" });
  f.delta(text(80), { sessionID: "fast" });
  f.advance(3_000);
  f.delta("abcd", { sessionID: "slow" });
  f.delta(text(80), { sessionID: "fast" });
  assert.equal(f.summary("root", "fast", "slow").tps, undefined);
  f.advance(3_000);
  f.delta("abcd", { sessionID: "slow" });
  f.delta(text(80), { sessionID: "fast" });
  for (let i = 0; i < 2; i++) {
    f.advance(250);
    f.delta(text(40), { sessionID: "fast" });
  }
  assert.equal(f.summary("slow").tps, 1 / 3);
  assert.equal(f.summary("fast").tps, 40);
  assert.equal(f.summary("root", "slow", "fast", "slow").tps, (2_000 + 20_000) / 6_500);
  f.advance(2_000);
  assert.equal(f.summary("root", "slow", "fast").tps, 1 / 3);
});

test("completed TPS weights generated tokens by total provider streaming duration", () => {
  const messages: UsageMessage[] = [
    { id: "a", type: "assistant", time: { created: 1_000, streamed: 3_000 }, tokens: { output: 80, reasoning: 20 } },
    { id: "b", type: "assistant", time: { created: 4_000, streamed: 5_000 }, tokens: { output: 20, reasoning: 30 } },
    { id: "compaction", type: "compaction", time: { created: 0, streamed: 1_000 }, tokens: { output: 9_999 } },
    { id: "zero", type: "assistant", time: { created: 5_000, streamed: 6_000 }, tokens: { output: 0 } },
    { id: "invalid", type: "assistant", time: { created: 8_000, streamed: 7_000 }, tokens: { output: 100 } },
  ];
  assert.equal(historicalPerformance(messages).tps, 50);
  assert.equal(historicalPerformance([{ id: "missing", type: "assistant", tokens: { output: 10 } }]).tps, undefined);
});

test("TTFT averages only measurable first output and runtime observations override history", () => {
  const messages: UsageMessage[] = [
    { id: "reasoning", type: "assistant", time: { created: 1_000 }, content: [
      { type: "reasoning", text: "thinking", time: { created: 1_300 } },
    ] },
    { id: "tool", type: "assistant", time: { created: 2_000 }, content: [
      { type: "tool", time: { created: 2_700 } },
    ] },
    { id: "plain-text", type: "assistant", time: { created: 3_000 }, content: [
      { type: "text", text: "answer" },
      { type: "reasoning", text: "later", time: { created: 3_900 } },
    ] },
    { id: "bad-clock", type: "assistant", time: { created: 5_000 }, content: [
      { type: "reasoning", text: "bad", time: { created: 4_000 } },
    ] },
  ];
  assert.equal(historicalPerformance(messages).ttft, 500);
  assert.equal(historicalPerformance(messages, [
    { messageID: "reasoning", sessionID: "root", started: 1_000, first: 1_100 },
    { messageID: "live", sessionID: "root", started: 6_000, first: 6_400 },
  ]).ttft, 400);
  assert.equal(historicalPerformance([{ id: "text", type: "assistant", time: { created: 0 }, content: [{ type: "text", text: "x" }] }]).ttft, undefined);
});

test("a single delta exposes TTFT but no estimated TPS yet", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start-a", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }));
  assert.equal(tracker.handle(event("session.text.delta", "delta-a", 1_500, { assistantMessageID: "a", sessionID: "root", delta: "abcd" })), true);
  assert.deepEqual(tracker.summary([], ["root"]), { ttft: 500 });
  tracker.dispose();
});

test("live TPS starts at exactly 20 estimated tokens, otherwise retaining historical TPS", t => {
  const history: UsageMessage[] = [{ id: "completed", type: "assistant", time: { created: 0, streamed: 1_000 }, tokens: { output: 30 } }];
  for (const bytes of [79, 80, 81]) {
    const tracker = new PerformanceMonitor();
    t.after(() => tracker.dispose());
    tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }));
    for (const [index, time] of [1_000, 1_250, 1_500].entries()) tracker.handle(event("session.text.delta", `${time}`, time, {
      assistantMessageID: "a", sessionID: "root", delta: text(index === 0 ? bytes - 2 : 1),
    }));
    assert.deepEqual(tracker.summary([], ["root"]), bytes < 80 ? { ttft: 0 } : { tps: 1, tpsEstimated: true, ttft: 0 });
    assert.deepEqual(tracker.summary(history, ["root"]), { tps: bytes < 80 ? 30 : 1, tpsEstimated: true, ttft: 0 });
  }
});

test("the response threshold counts UTF-8 baseline, reasoning and tool-input bytes", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  tracker.handle(event("session.text.delta", "baseline", 0, { assistantMessageID: "a", sessionID: "root", delta: "中".repeat(25) }));
  tracker.handle(event("session.reasoning.delta", "reasoning", 250, { assistantMessageID: "a", sessionID: "root", delta: "😀" }));
  tracker.handle(event("session.tool.input.delta", "tool", 500, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
  assert.deepEqual(tracker.summary([], ["root"]), { tps: 2.5, tpsEstimated: true, ttft: 0 });
});

test("three batches means 100 ms merged batches, not raw delta count or byte volume", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const time of [0, 99, 500, 599]) {
    tracker.handle(event("session.text.delta", `${time}`, time, { assistantMessageID: "a", sessionID: "root", delta: text(40) }));
    assert.deepEqual(tracker.summary([], ["root"]), { ttft: 0 });
  }
  tracker.handle(event("session.text.delta", "third-batch", 600, { assistantMessageID: "a", sessionID: "root", delta: text(40) }));
  assert.deepEqual(tracker.summary([], ["root"]), { tps: (120 / 4) / 0.501, tpsEstimated: true, ttft: 0 });
  assert.equal(estimatedLiveTps([{ time: 0, bytes: 40_000 }, { time: 500, bytes: 40_000 }]), undefined);
});

test("three batches and 20 tokens still require at least 500 ms of observation", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const time of [0, 100, 499]) tracker.handle(event("session.text.delta", `${time}`, time, {
    assistantMessageID: "a", sessionID: "root", delta: text(40),
  }));
  assert.deepEqual(tracker.summary([], ["root"]), { ttft: 0 });
  tracker.handle(event("session.text.delta", "500", 500, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
  assert.deepEqual(tracker.summary([], ["root"]), { tps: 40.5, tpsEstimated: true, ttft: 0 });
});

test("response-wide token totals survive window eviction and quiet expiry but batch readiness does not", t => {
  for (const quiet of [false, true]) {
    const tracker = new PerformanceMonitor();
    t.after(() => tracker.dispose());
    tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
    for (const time of [0, 250, 500]) tracker.handle(event("session.text.delta", `${time}`, time, {
      assistantMessageID: "a", sessionID: "root", delta: text(time === 0 ? 40 : 20),
    }));
    assert.equal(tracker.summary([], ["root"]).tps, 20);
    for (const [index, time] of (quiet ? [2_500, 2_750, 3_000] : [1_500, 2_500, 3_000]).entries()) {
      tracker.handle(event("session.text.delta", `resume-${time}`, time, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
      if (quiet && index < 2) assert.equal(tracker.summary([], ["root"]).tps, undefined);
    }
    assert.equal(tracker.summary([], ["root"]).tpsEstimated, true, "the current window contains only three bytes");
    if (quiet) assert.equal(tracker.summary([], ["root"]).tps, 1, "resumption starts fresh smoothing");
  }
});

test("token readiness belongs to each response, never the session or the tree", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  for (const [sessionID, messageID, started] of [["root", "a", 0], ["child", "b", 0], ["root", "c", 1_000]] as const) {
    tracker.handle(event("session.step.started", `start-${messageID}`, started, { assistantMessageID: messageID, sessionID, started }));
    for (const offset of [0, 250, 500]) tracker.handle(event("session.text.delta", `${messageID}-${offset}`, started + offset, {
      assistantMessageID: messageID, sessionID, delta: text(20),
    }));
    assert.equal(tracker.summary([], ["root", "child"]).tps, undefined, "separate 15-token responses must not pool their bytes");
  }
  tracker.handle(event("session.text.delta", "c-ready", 1_600, { assistantMessageID: "c", sessionID: "root", delta: text(20) }));
  assert.equal(tracker.summary([], ["root"]).tps, 25);
  assert.equal(tracker.summary([], ["child"]).tps, undefined);
  tracker.handle(event("session.step.started", "start-d", 2_000, { assistantMessageID: "d", sessionID: "root", started: 2_000 }));
  for (const time of [2_000, 2_250, 2_500]) tracker.handle(event("session.text.delta", `d-${time}`, time, {
    assistantMessageID: "d", sessionID: "root", delta: text(20),
  }));
  assert.equal(tracker.summary([], ["root"]).tps, undefined, "a new response does not inherit readiness");
});

test("duplicate and empty deltas cannot satisfy the token or batch threshold", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const time of [0, 250, 500]) tracker.handle(event("session.text.delta", `${time}`, time, {
    assistantMessageID: "a", sessionID: "root", delta: text(time === 0 ? 77 : 1),
  }));
  tracker.handle(event("session.text.delta", "500", 500, { assistantMessageID: "a", sessionID: "root", delta: text(80) }));
  tracker.handle(event("session.text.delta", "empty", 600, { assistantMessageID: "a", sessionID: "root", delta: "" }));
  assert.deepEqual(tracker.summary([], ["root"]), { ttft: 0 });
  tracker.handle(event("session.text.delta", "ready", 600, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
  assert.deepEqual(tracker.summary([], ["root"]), { tps: 1.25, tpsEstimated: true, ttft: 0 });
});

test("streaming tracker estimates UTF-8 deltas, de-duplicates events and aggregates active steps", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start-a", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }));
  assert.equal(tracker.handle(event("session.text.delta", "delta-a", 1_500, { assistantMessageID: "a", sessionID: "root", delta: text(80) })), true);
  assert.deepEqual(tracker.summary([], ["root", "child"]), { ttft: 500 });
  assert.equal(tracker.handle(event("session.text.delta", "delta-a", 1_500, { assistantMessageID: "a", sessionID: "root", delta: text(80) })), false);
  tracker.handle(event("session.reasoning.delta", "delta-a-mid", 1_750, { assistantMessageID: "a", sessionID: "root", delta: "ab" }));
  tracker.handle(event("session.reasoning.delta", "delta-a2", 2_000, { assistantMessageID: "a", sessionID: "root", delta: "é" }));
  // The first batch is the baseline: 4 subsequent bytes over 500 ms => 2 tok/s.
  assert.deepEqual(tracker.summary([], ["root", "child"]), { tps: 2, tpsEstimated: true, ttft: 500 });

  tracker.handle(event("session.step.started", "start-b", 1_000, { assistantMessageID: "b", sessionID: "child", started: 1_000 }));
  tracker.handle(event("session.tool.input.delta", "delta-b", 2_000, { assistantMessageID: "b", sessionID: "child", delta: text(80) }));
  // Step B has a single sample and contributes no rate yet; the tree still shows step A.
  assert.deepEqual(tracker.summary([], ["root", "child"]), { tps: 2, tpsEstimated: true, ttft: 750 });

  tracker.handle(event("session.tool.input.delta", "delta-b-mid", 2_250, { assistantMessageID: "b", sessionID: "child", delta: "abcd" }));
  tracker.handle(event("session.tool.input.delta", "delta-b2", 2_500, { assistantMessageID: "b", sessionID: "child", delta: "efgh" }));
  // Step B: 8 subsequent bytes over 500 ms => 4 tok/s. Tree average: (2 + 4) / 2.
  assert.equal(tracker.summary([], ["root", "child"]).tps, 3);

  tracker.handle(event("session.step.streamed", "stream-a", 3_500, { assistantMessageID: "a", sessionID: "root" }));
  // Stream markers without bytes must not stretch the observable window.
  assert.equal(tracker.summary([], ["root", "child"]).tps, 3);
  tracker.handle(event("session.step.ended", "end-a", 3_600, { assistantMessageID: "a", sessionID: "root" }));
  tracker.reconcile([
    { id: "a", type: "assistant", time: { created: 1_000, streamed: 2_500 }, tokens: { output: 15 } },
  ], ["root", "child"]);
  const completed = { id: "a", type: "assistant", time: { created: 1_000, streamed: 2_500 }, tokens: { output: 15 } } as UsageMessage;
  const live = tracker.summary([completed], ["root", "child"]);
  // Step B is still streaming, so its windowed estimate replaces the completed value.
  assert.equal(live.tps, 4);
  assert.equal(live.tpsEstimated, true);
  assert.equal(live.ttft, 750);
  tracker.dispose();
});

test("pre-first-token waiting does not dilute live TPS", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  tracker.handle(event("session.text.delta", "first", 10_000, { assistantMessageID: "a", sessionID: "root", delta: text(400) }));
  tracker.handle(event("session.text.delta", "middle", 10_250, { assistantMessageID: "a", sessionID: "root", delta: text(200) }));
  tracker.handle(event("session.text.delta", "second", 11_000, { assistantMessageID: "a", sessionID: "root", delta: text(200) }));
  const summary = tracker.summary([], ["root"]);
  // 400 bytes after the first batch => 100 tokens over 1 s, without the 10 s TTFT.
  assert.equal(summary.tps, 100);
  assert.equal(summary.tpsEstimated, true);
  assert.equal(summary.ttft, 10_000);
  tracker.dispose();
});

test("live TPS changes leave TTFT semantics untouched", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }));
  tracker.handle(event("session.text.delta", "first", 3_500, { assistantMessageID: "a", sessionID: "root", delta: text(80) }));
  tracker.handle(event("session.text.delta", "middle", 3_750, { assistantMessageID: "a", sessionID: "root", delta: "ef" }));
  tracker.handle(event("session.text.delta", "second", 4_000, { assistantMessageID: "a", sessionID: "root", delta: "gh" }));
  const summary = tracker.summary([], ["root"]);
  assert.equal(summary.ttft, 2_500);
  assert.equal(summary.tps, 2);
  tracker.dispose();
});

test("sliding window drops samples older than two seconds", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  tracker.handle(event("session.text.delta", "t0", 0, { assistantMessageID: "a", sessionID: "root", delta: text(100) }));
  tracker.handle(event("session.text.delta", "t-mid", 250, { assistantMessageID: "a", sessionID: "root", delta: text(50) }));
  tracker.handle(event("session.text.delta", "t1", 1_000, { assistantMessageID: "a", sessionID: "root", delta: text(50) }));
  assert.equal(tracker.summary([], ["root"]).tps, 25);
  tracker.handle(event("session.text.delta", "t2", 4_000, { assistantMessageID: "a", sessionID: "root", delta: text(400) }));
  assert.equal(tracker.summary([], ["root"]).tps, undefined, "one remaining sample cannot expose the cached rate");
  tracker.handle(event("session.text.delta", "t3-mid", 4_250, { assistantMessageID: "a", sessionID: "root", delta: text(200) }));
  tracker.handle(event("session.text.delta", "t3", 5_000, { assistantMessageID: "a", sessionID: "root", delta: text(200) }));
  // A quiet gap resets both the baseline and the old smoothing state.
  const summary = tracker.summary([], ["root"]);
  assert.equal(summary.tps, 100);
  tracker.dispose();
});

test("fast recent output quickly replaces an old slow average", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (let i = 0; i < 5; i++) {
    tracker.handle(event("session.text.delta", `slow-${i}`, i * 1_000, { assistantMessageID: "a", sessionID: "root", delta: "abcd" }));
  }
  tracker.handle(event("session.text.delta", "fast-1", 5_000, { assistantMessageID: "a", sessionID: "root", delta: text(120) }));
  tracker.handle(event("session.text.delta", "fast-2", 6_000, { assistantMessageID: "a", sessionID: "root", delta: text(120) }));
  tracker.handle(event("session.text.delta", "fast-3", 7_000, { assistantMessageID: "a", sessionID: "root", delta: text(120) }));
  const summary = tracker.summary([], ["root"]);
  assert.ok(summary.tps !== undefined && summary.tps > 25, `expected fast window, got ${summary.tps}`);
  tracker.dispose();
});

test("completed provider usage replaces the live estimate", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "live", sessionID: "root", started: 1_000 }));
  tracker.handle(event("session.text.delta", "first", 1_200, { assistantMessageID: "live", sessionID: "root", delta: text(80) }));
  tracker.handle(event("session.text.delta", "middle", 1_450, { assistantMessageID: "live", sessionID: "root", delta: "ef" }));
  tracker.handle(event("session.text.delta", "second", 1_700, { assistantMessageID: "live", sessionID: "root", delta: "gh" }));
  const live = tracker.summary([], ["root"]);
  assert.equal(live.tpsEstimated, true);
  assert.ok(live.tps !== undefined && live.tps > 0);
  tracker.handle(event("session.step.ended", "end", 1_900, { assistantMessageID: "live", sessionID: "root" }));
  const history: UsageMessage[] = [{ id: "live", type: "assistant", time: { created: 1_000, firstToken: 1_200, streamed: 2_000 },
    tokens: { output: 20, reasoning: 10 } }];
  tracker.reconcile(history, ["root"]);
  const completed = tracker.summary(history, ["root"]);
  assert.equal(completed.tps, 37.5);
  assert.equal(completed.tpsEstimated, undefined);
  tracker.dispose();
});

test("concurrent steps keep independent windows and aggregate within one tree", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start-root", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }));
  tracker.handle(event("session.text.delta", "root-1", 1_000, { assistantMessageID: "a", sessionID: "root", delta: text(40) }));
  tracker.handle(event("session.text.delta", "root-mid", 1_250, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
  tracker.handle(event("session.text.delta", "root-2", 1_500, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
  tracker.handle(event("session.step.started", "start-child", 1_000, { assistantMessageID: "b", sessionID: "child", started: 1_000 }));
  tracker.handle(event("session.text.delta", "child-1", 1_000, { assistantMessageID: "b", sessionID: "child", delta: text(80) }));
  tracker.handle(event("session.text.delta", "child-mid", 1_250, { assistantMessageID: "b", sessionID: "child", delta: text(40) }));
  tracker.handle(event("session.text.delta", "child-2", 1_500, { assistantMessageID: "b", sessionID: "child", delta: text(40) }));
  // Root: 40 subsequent bytes / 4 / 0.5 s = 20. Child: 80 / 4 / 0.5 = 40.
  assert.equal(tracker.summary([], ["root"]).tps, 20);
  assert.equal(tracker.summary([], ["child"]).tps, 40);
  assert.equal(tracker.summary([], ["root", "child"]).tps, 30);
  assert.deepEqual(tracker.summary([], ["other"]), {});

  tracker.handle(event("session.text.delta", "root-3", 2_000, { assistantMessageID: "a", sessionID: "root", delta: text(400) }));
  // Root eases from 20 toward 110. Child keeps 40 over a shorter window.
  assert.equal(tracker.summary([], ["root"]).tps, 51.5);
  assert.equal(tracker.summary([], ["child"]).tps, 40);
  assert.equal(tracker.summary([], ["root", "child"]).tps, (51.5 * 1_000 + 40 * 500) / 1_500);

  tracker.handle(event("session.text.delta", "child-3", 2_000, { assistantMessageID: "b", sessionID: "child", delta: text(80) }));
  // Child stays at 40; both windows now span one second.
  assert.equal(tracker.summary([], ["child"]).tps, 40);
  assert.equal(tracker.summary([], ["root", "child"]).tps, 45.75);
  assert.equal(tracker.summary([], ["root"]).tps, 51.5);

  tracker.handle({ type: "session.deleted", data: { sessionID: "child" } });
  assert.equal(tracker.summary([], ["root", "child"]).tps, 51.5);
  tracker.dispose();
});

test("monitor captures every tree while summaries remain scoped to explicit session sets", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "other-start", 0, { assistantMessageID: "other", sessionID: "other", started: 0 }));
  tracker.handle(event("session.text.delta", "other-delta-1", 100, { assistantMessageID: "other", sessionID: "other", delta: text(80) }));
  tracker.handle(event("session.text.delta", "other-delta-mid", 350, { assistantMessageID: "other", sessionID: "other", delta: "xx" }));
  tracker.handle(event("session.text.delta", "other-delta-2", 600, { assistantMessageID: "other", sessionID: "other", delta: "xx" }));
  assert.deepEqual(tracker.summary([], ["root"]), {});
  assert.deepEqual(tracker.summary([], ["other"]), { tps: 2, tpsEstimated: true, ttft: 100 });

  tracker.handle(event("session.step.started", "child-start", 0, { assistantMessageID: "child-message", sessionID: "child", started: 0 }));
  tracker.handle(event("session.text.delta", "child-delta-1", 250, { assistantMessageID: "child-message", sessionID: "child", delta: text(80) }));
  tracker.handle(event("session.text.delta", "child-delta-mid", 500, { assistantMessageID: "child-message", sessionID: "child", delta: "xxxx" }));
  tracker.handle(event("session.text.delta", "child-delta-2", 750, { assistantMessageID: "child-message", sessionID: "child", delta: "xxxx" }));
  assert.equal(tracker.summary([], ["root", "child"]).tps, 4);
  assert.deepEqual(tracker.summary([], ["other"]), { tps: 2, tpsEstimated: true, ttft: 100 });

  tracker.handle({ type: "session.deleted", data: { sessionID: "other" } });
  assert.deepEqual(tracker.summary([], ["other"]), {});
  assert.equal(tracker.summary([], ["root", "child"]).tps, 4);
  tracker.dispose();
});

test("duplicate event IDs count once", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }));
  assert.equal(tracker.handle(event("session.text.delta", "dup", 1_200, { assistantMessageID: "a", sessionID: "root", delta: text(80) })), true);
  assert.equal(tracker.handle(event("session.text.delta", "dup", 1_200, { assistantMessageID: "a", sessionID: "root", delta: text(80) })), false);
  tracker.handle(event("session.text.delta", "middle", 1_450, { assistantMessageID: "a", sessionID: "root", delta: "ef" }));
  tracker.handle(event("session.text.delta", "next", 1_700, { assistantMessageID: "a", sessionID: "root", delta: "gh" }));
  assert.equal(tracker.summary([], ["root"]).tps, 2);
  tracker.dispose();
});

test("unicode deltas use UTF-8 bytes without claiming tokenizer precision", () => {
  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }));
  tracker.handle(event("session.text.delta", "en", 1_000, { assistantMessageID: "a", sessionID: "root", delta: text(80) }));
  tracker.handle(event("session.text.delta", "zh", 1_200, { assistantMessageID: "a", sessionID: "root", delta: "中文" }));
  tracker.handle(event("session.reasoning.delta", "emoji", 1_400, { assistantMessageID: "a", sessionID: "root", delta: "😀" }));
  tracker.handle(event("session.tool.input.delta", "code", 1_600, { assistantMessageID: "a", sessionID: "root", delta: '{"a":1}' }));
  const summary = tracker.summary([], ["root"]);
  // Baseline excluded, then 6 + 4 + 7 UTF-8 bytes over 600 ms.
  assert.ok(summary.tps !== undefined && Math.abs(summary.tps - (17 / 4) / 0.6) < 1e-10);
  assert.equal(summary.tpsEstimated, true);
  tracker.dispose();
});

test("EWMA smoothing advances only for new samples, never summary reads", () => {
  assert.equal(estimatedLiveTps([]), undefined);
  assert.equal(estimatedLiveTps([{ time: 1_000, bytes: 4 }]), undefined);
  assert.equal(estimatedLiveTps([{ time: 1_000, bytes: 4 }, { time: 1_000, bytes: 4 }]), undefined);
  assert.equal(smoothLiveTps(undefined, 20), 20);
  assert.equal(smoothLiveTps(20, 80), 20 * 0.65 + 80 * 0.35);

  const tracker = new PerformanceMonitor();
  tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }));
  tracker.handle(event("session.text.delta", "first", 1_000, { assistantMessageID: "a", sessionID: "root", delta: text(40) }));
  tracker.handle(event("session.text.delta", "middle", 1_250, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
  tracker.handle(event("session.text.delta", "second", 2_000, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
  assert.equal(tracker.summary([], ["root"]).tps, 10);
  tracker.handle(event("session.text.delta", "third", 2_500, { assistantMessageID: "a", sessionID: "root", delta: text(400) }));
  // Raw is 440 / 4 / 1.5; smooth once over the elapsed 500 ms.
  const prepared = preparePerformance([]);
  const eased = 10 * 0.65 + (110 / 1.5) * 0.35;
  const expected = { tps: eased, tpsEstimated: true, ttft: 0 };
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(tracker.summary([], ["root"]), expected);
    assert.deepEqual(tracker.summaryPrepared(prepared, ["root"]), expected);
  }
  assert.equal(tracker.handle(event("session.text.delta", "third", 2_500, { assistantMessageID: "a", sessionID: "root", delta: text(400) })), false);
  assert.equal(tracker.handle(event("session.text.delta", "empty", 2_750, { assistantMessageID: "a", sessionID: "root", delta: "" })), false);
  tracker.handle(event("session.step.streamed", "streamed", 3_000, { assistantMessageID: "a", sessionID: "root" }));
  assert.deepEqual(tracker.summaryPrepared(prepared, ["root"]), expected);

  tracker.handle(event("session.text.delta", "fourth", 3_000, { assistantMessageID: "a", sessionID: "root", delta: text(160) }));
  assert.equal(tracker.summary([], ["root"]).tps, eased * 0.65 + 75 * 0.35);
  assert.equal(tracker.summaryPrepared(prepared, ["root"]).tps, eased * 0.65 + 75 * 0.35);
  tracker.dispose();
});

test("live TPS is independent of summary read frequency, including no readers", t => {
  const stream = [
    event("session.step.started", "start", 1_000, { assistantMessageID: "a", sessionID: "root", started: 1_000 }),
    event("session.text.delta", "first", 1_000, { assistantMessageID: "a", sessionID: "root", delta: text(40) }),
    event("session.reasoning.delta", "middle", 1_250, { assistantMessageID: "a", sessionID: "root", delta: text(20) }),
    event("session.reasoning.delta", "second", 2_000, { assistantMessageID: "a", sessionID: "root", delta: text(20) }),
    event("session.tool.input.delta", "third", 2_500, { assistantMessageID: "a", sessionID: "root", delta: text(400) }),
  ];
  const prepared = preparePerformance([]);
  for (const reads of [0, 1, 3]) {
    const tracker = new PerformanceMonitor();
    t.after(() => tracker.dispose());
    for (const sample of stream) {
      tracker.handle(sample);
      for (let i = 0; i < reads; i++) {
        tracker.summary([], ["root"]);
        tracker.summaryPrepared(prepared, ["root"]);
      }
    }
    assert.deepEqual(tracker.summaryPrepared(prepared, ["root"]), { tps: 10 * 0.65 + (110 / 1.5) * 0.35, tpsEstimated: true, ttft: 0 }, `${reads} reads per event`);
  }
});

for (const order of ["snapshot first", "end first"] as const) {
  test(`TTFT expires after ${order} without losing the live sample`, () => {
    let now = 10_000;
    const tracker = new PerformanceMonitor(undefined, { retention: 100, monotonic: () => now });
    const history: UsageMessage[] = [{ id: "live", type: "assistant", time: { created: 1_000, streamed: 1_800 },
      tokens: { output: 8 }, content: [{ type: "text", text: "answer" }] }];
    tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "live", sessionID: "root", started: 1_000 }));
    tracker.handle(event("session.text.delta", "delta", 1_200, { assistantMessageID: "live", sessionID: "root", delta: "answer" }));
    tracker.handle(event("session.step.streamed", "streamed", 1_800, { assistantMessageID: "live", sessionID: "root" }));
    assert.equal(tracker.summary([], ["root"]).ttft, 200);
    if (order === "snapshot first") tracker.reconcile(history, ["root"]);
    tracker.handle(event("session.step.ended", "end", 1_900, { assistantMessageID: "live", sessionID: "root" }));
    if (order === "end first") tracker.reconcile(history, ["root"]);
    assert.deepEqual(tracker.summary(history, ["root"]), { tps: 10, tpsEstimated: true, ttft: 200 });
    now += 101;
    tracker.handle({ type: "noop", data: {} });
    assert.deepEqual(tracker.summary(history, ["root"]), { tps: 10, tpsEstimated: true });
    tracker.dispose();
  });
}

test("a completed history without an end event also expires", () => {
  let now = 10_000;
  const tracker = new PerformanceMonitor(undefined, { retention: 100, monotonic: () => now });
  tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "live", sessionID: "root", started: 1_000 }));
  tracker.handle(event("session.text.delta", "delta", 1_200, { assistantMessageID: "live", sessionID: "root", delta: "abcd" }));
  tracker.handle(event("session.text.delta", "delta-2", 1_400, { assistantMessageID: "live", sessionID: "root", delta: "efgh" }));
  tracker.handle(event("session.step.streamed", "streamed", 1_800, { assistantMessageID: "live", sessionID: "root" }));
  const history: UsageMessage[] = [{ id: "live", type: "assistant", time: { created: 1_000, streamed: 1_800, completed: 2_000 }, tokens: { output: 8 } }];
  tracker.reconcile(history, ["root"]);
  assert.deepEqual(tracker.summary(history, ["root"]), { tps: 10, tpsEstimated: true, ttft: 200 });
  now += 101;
  tracker.handle({ type: "noop", data: {} });
  assert.deepEqual(tracker.summary(history, ["root"]), { tps: 10, tpsEstimated: true });
  tracker.dispose();
});

test("a delta after an early snapshot restores live TPS and retains TTFT", () => {
  let now = 10_000;
  const tracker = new PerformanceMonitor(undefined, { retention: 100, monotonic: () => now });
  tracker.handle(event("session.step.started", "start", 1_000, { assistantMessageID: "live", sessionID: "root", started: 1_000 }));
  tracker.handle(event("session.text.delta", "first", 1_200, { assistantMessageID: "live", sessionID: "root", delta: text(80) }));
  const early: UsageMessage[] = [{ id: "live", type: "assistant", tokens: { output: 1 } }];
  tracker.reconcile(early, ["root"]);
  assert.deepEqual(tracker.summary(early, ["root"]), { ttft: 200 });
  now += 50;
  tracker.handle(event("session.text.delta", "middle", 1_450, { assistantMessageID: "live", sessionID: "root", delta: "ef" }));
  tracker.handle(event("session.text.delta", "second", 1_700, { assistantMessageID: "live", sessionID: "root", delta: "gh" }));
  assert.deepEqual(tracker.summary(early, ["root"]), { tps: 2, tpsEstimated: true, ttft: 200 });
  now += 60;
  tracker.handle({ type: "noop", data: {} });
  assert.equal(tracker.summary(early, ["root"]).ttft, 200, "an early usage snapshot does not expire an unfinished TTFT sample");
  tracker.dispose();
});

test("live rate requires 500 ms and excludes all bytes at the baseline timestamp", () => {
  assert.equal(estimatedLiveTps([{ time: 0, bytes: 40_000 }, { time: 250, bytes: 2 }, { time: 499, bytes: 2 }]), undefined);
  assert.equal(estimatedLiveTps([{ time: 0, bytes: 40_000 }, { time: 250, bytes: 2 }, { time: 500, bytes: 2 }]), 2);
  assert.equal(estimatedLiveTps([{ time: 0, bytes: 40_000 }, { time: 0, bytes: 40_000 }, { time: 250, bytes: 2 }, { time: 500, bytes: 2 }]), 2);
  for (const samples of [
    [{ time: NaN, bytes: 4 }, { time: 250, bytes: 4 }, { time: 500, bytes: 4 }],
    [{ time: 0, bytes: -4 }, { time: 250, bytes: 4 }, { time: 500, bytes: 4 }],
    [{ time: 0, bytes: 4 }, { time: 250, bytes: 4 }, { time: 500, bytes: Infinity }],
    [{ time: 0, bytes: 4 }, { time: 600, bytes: 4 }, { time: 500, bytes: 4 }],
    [{ time: 0, bytes: 4 }, { time: 250, bytes: 0 }, { time: 500, bytes: 0 }],
  ]) assert.equal(estimatedLiveTps(samples), undefined);
});

test("Responses-style startup summary bursts are one baseline, not thousands of tok/s", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const [id, time] of [["summary-1", 10_000], ["summary-2", 10_010]] as const) {
    tracker.handle(event("session.reasoning.delta", id, time, { assistantMessageID: "a", sessionID: "root", delta: text(400) }));
    assert.deepEqual(tracker.summary([], ["root"]), { ttft: 10_000 });
  }
  // The complete 800-byte burst is excluded; only subsequent text is measured.
  tracker.handle(event("session.text.delta", "text-mid", 10_260, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
  tracker.handle(event("session.text.delta", "text", 10_510, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
  assert.deepEqual(tracker.summary([], ["root"]), { tps: 20, tpsEstimated: true, ttft: 10_000 });
});

test("fragmenting a baseline burst, including same-time deltas, preserves its rate and TTFT", t => {
  for (const fragmented of [false, true]) {
    const tracker = new PerformanceMonitor();
    t.after(() => tracker.dispose());
    tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
    const burst: Array<readonly [number, number]> = fragmented ? Array.from({ length: 50 }, (_, index) => [index * 2, 40]) : [[0, 40], [98, 1960]];
    for (const [time, bytes] of burst) tracker.handle(event("session.reasoning.delta", `summary-${time}`, 1_000 + time, {
      assistantMessageID: "a", sessionID: "root", delta: text(bytes),
    }));
    tracker.handle(event("session.reasoning.delta", "same-time", 1_098, { assistantMessageID: "a", sessionID: "root", delta: text(400) }));
    tracker.handle(event("session.text.delta", "text-mid", 1_348, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
    tracker.handle(event("session.text.delta", "text", 1_598, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
    assert.deepEqual(tracker.summary([], ["root"]), { tps: 20, tpsEstimated: true, ttft: 1_000 });
  }
});

test("a summary burst after a long gap cannot revive the old smoothing value", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const [time, bytes] of [[0, 40], [250, 20], [500, 20], [5_000, 400], [5_010, 400]] as const) {
    tracker.handle(event("session.reasoning.delta", `${time}`, time, { assistantMessageID: "a", sessionID: "root", delta: text(bytes) }));
  }
  assert.deepEqual(tracker.summary([], ["root"]), { ttft: 0 });
  tracker.handle(event("session.text.delta", "resumed-mid", 5_260, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
  tracker.handle(event("session.text.delta", "resumed", 5_510, { assistantMessageID: "a", sessionID: "root", delta: text(20) }));
  assert.deepEqual(tracker.summary([], ["root"]), { tps: 20, tpsEstimated: true, ttft: 0 });
});

test("smoothing follows elapsed time, not delta count, and batches sub-100 ms deliveries", t => {
  let fragmented = 20;
  for (let i = 0; i < 10; i++) fragmented = smoothLiveTps(fragmented, 80, 50);
  assert.ok(Math.abs(fragmented - smoothLiveTps(20, 80, 500)) < 1e-10);
  assert.equal(smoothLiveTps(20, 80, 0), 20);
  assert.equal(smoothLiveTps(20, 80, -1), 20);
  assert.equal(smoothLiveTps(20, 80, NaN), 20);
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const time of [0, 250, 500]) tracker.handle(event("session.text.delta", `${time}`, time, {
    assistantMessageID: "a", sessionID: "root", delta: text(time === 0 ? 40 : 20),
  }));
  assert.equal(tracker.summary([], ["root"]).tps, 20);
  for (let i = 1; i < 100; i++) tracker.handle(event("session.text.delta", `burst-${i}`, 500 + i, {
    assistantMessageID: "a", sessionID: "root", delta: "a",
  }));
  assert.equal(tracker.summary([], ["root"]).tps, 20, "fragment count alone does not advance smoothing");
  tracker.handle(event("session.text.delta", "next-batch", 600, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
  const alpha = 1 - 0.65 ** 0.2;
  assert.equal(tracker.summary([], ["root"]).tps, 20 * (1 - alpha) + (140 / 4 / 0.6) * alpha);
});

test("valid high-rate streams are not subject to a model-specific multiplier or hard cap", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  tracker.handle(event("session.tool.input.delta", "baseline", 0, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
  tracker.handle(event("session.tool.input.delta", "middle", 250, { assistantMessageID: "a", sessionID: "root", delta: text(5_000) }));
  tracker.handle(event("session.tool.input.delta", "output", 500, { assistantMessageID: "a", sessionID: "root", delta: text(5_000) }));
  assert.equal(tracker.summary([], ["root"]).tps, 5_000);
});

test("out-of-order deltas cannot corrupt the window or advance its smoothing", t => {
  const tracker = new PerformanceMonitor();
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const time of [0, 250, 500]) tracker.handle(event("session.text.delta", `${time}`, time, {
    assistantMessageID: "a", sessionID: "root", delta: text(time === 0 ? 40 : 20),
  }));
  assert.equal(tracker.handle(event("session.text.delta", "old", 200, {
    assistantMessageID: "a", sessionID: "root", delta: text(40_000),
  })), false);
  assert.deepEqual(tracker.summary([], ["root"]), { tps: 20, tpsEstimated: true, ttft: 0 });
});

test("quiet live TPS expires without events using monotonic age, retaining TTFT and historical TPS", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let mono = 0, wall = 8e15;
  t.mock.method(Date, "now", () => wall);
  const tracker = new PerformanceMonitor(undefined, { monotonic: () => mono });
  t.after(() => tracker.dispose());
  const changes: string[] = [];
  tracker.listen(sessionID => changes.push(sessionID));
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const time of [500, 750, 1_000]) tracker.handle(event("session.text.delta", `${time}`, time, {
    assistantMessageID: "a", sessionID: "root", delta: text(time === 500 ? 40 : 20),
  }));
  const history: UsageMessage[] = [{ id: "completed", type: "assistant", time: { created: 0, streamed: 1_000 }, tokens: { output: 30 } }];
  assert.equal(tracker.summary(history, ["root"]).tps, 20);
  wall -= 100_000;
  mono = 1_999;
  t.mock.timers.tick(1_999);
  assert.equal(tracker.summary(history, ["root"]).tps, 20);
  const before = changes.length;
  mono = 2_000;
  assert.deepEqual(tracker.summary(history, ["root"]), { tps: 30, tpsEstimated: true, ttft: 500 }, "reads reject expired values before the timeout runs");
  t.mock.timers.tick(1);
  assert.deepEqual(changes.slice(before), ["root"]);
  assert.deepEqual(tracker.summary([], ["root"]), { ttft: 500 });
  mono += 10_000;
  t.mock.timers.tick(10_000);
  assert.equal(changes.length, before + 1, "no periodic ticker remains after expiry");
  tracker.handle(event("session.text.delta", "resume-1", 20_000, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
  tracker.handle(event("session.text.delta", "resume-mid", 20_250, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
  assert.deepEqual(tracker.summary(history, ["root"]), { tps: 30, tpsEstimated: true, ttft: 500 }, "two fresh batches still fall back to history");
  tracker.handle(event("session.text.delta", "resume-2", 20_500, { assistantMessageID: "a", sessionID: "root", delta: "a" }));
  assert.deepEqual(tracker.summary([], ["root"]), { tps: 1, tpsEstimated: true, ttft: 500 }, "expiry retains response-wide token readiness");
});

test("deletion and disposal cancel quiet-window expiry callbacks", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let mono = 0;
  for (const dispose of [false, true]) {
    const tracker = new PerformanceMonitor(undefined, { monotonic: () => mono });
    let changes = 0;
    tracker.listen(() => changes++);
    tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
    for (const time of [0, 250, 500]) tracker.handle(event("session.text.delta", `${time}`, time, {
      assistantMessageID: "a", sessionID: "root", delta: text(time === 0 ? 40 : 20),
    }));
    if (dispose) tracker.dispose();
    else tracker.handle({ type: "session.deleted", data: { sessionID: "root" } });
    const before = changes;
    mono += 3_000;
    t.mock.timers.tick(3_000);
    assert.equal(changes, before);
    assert.deepEqual(tracker.summary([], ["root"]), {});
    tracker.dispose();
  }
});

test("each concurrent stream expires independently without changing other trees", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let mono = 0;
  const tracker = new PerformanceMonitor(undefined, { monotonic: () => mono });
  t.after(() => tracker.dispose());
  for (const [sessionID, bytes] of [["root", 40], ["child", 80]] as const) {
    tracker.handle(event("session.step.started", `start-${sessionID}`, 0, { assistantMessageID: sessionID, sessionID, started: 0 }));
    for (const time of [0, 250, 500]) tracker.handle(event("session.text.delta", `${sessionID}-${time}`, time, {
      assistantMessageID: sessionID, sessionID, delta: text(time === 0 ? bytes : bytes / 2),
    }));
    mono = 500;
  }
  assert.equal(tracker.summary([], ["root", "child"]).tps, 30);
  mono = 2_000;
  t.mock.timers.tick(2_000);
  assert.equal(tracker.summary([], ["root"]).tps, undefined);
  assert.equal(tracker.summary([], ["child"]).tps, 40);
  assert.equal(tracker.summary([], ["root", "child"]).tps, 40);
  assert.deepEqual(tracker.summary([], ["other"]), {});
});

test("stream markers, duplicate and empty deltas cannot keep quiet TPS alive", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let mono = 0;
  const tracker = new PerformanceMonitor(undefined, { monotonic: () => mono });
  t.after(() => tracker.dispose());
  tracker.handle(event("session.step.started", "start", 0, { assistantMessageID: "a", sessionID: "root", started: 0 }));
  for (const time of [0, 250, 500]) tracker.handle(event("session.text.delta", `${time}`, time, {
    assistantMessageID: "a", sessionID: "root", delta: text(time === 0 ? 40 : 20),
  }));
  mono = 1_000;
  t.mock.timers.tick(1_000);
  tracker.handle(event("session.step.streamed", "streamed", 1_500, { assistantMessageID: "a", sessionID: "root" }));
  tracker.handle(event("session.text.delta", "500", 500, { assistantMessageID: "a", sessionID: "root", delta: text(40) }));
  tracker.handle(event("session.text.delta", "empty", 1_500, { assistantMessageID: "a", sessionID: "root", delta: "" }));
  assert.equal(tracker.summary([], ["root"]).tps, 20);
  mono = 2_000;
  t.mock.timers.tick(1_000);
  assert.deepEqual(tracker.summary([], ["root"]), { ttft: 0 });
});
