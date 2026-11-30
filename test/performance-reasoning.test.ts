import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { historicalPerformance, reasoningVisibility } from "../src/core/performance.js";
import { PerformanceMonitor } from "../src/services/performance-monitor.js";
import type { PerformanceEvent } from "../src/services/performance-monitor.js";
import type { UsageMessage } from "../src/core/types.js";

const event = (type: string, id: string, created: number, data: Record<string, unknown>): PerformanceEvent => ({
  type, id, created, data,
});

const text = (bytes: number) => "a".repeat(bytes);
const summaryNative = { itemId: "rs_1", reasoningEncryptedContent: "encrypted-reasoning" };
const fullNative = { reasoningField: "reasoning_content" };

function delivery(t: TestContext) {
  let now = 0, sequence = 0;
  const monitor = new PerformanceMonitor(undefined, { monotonic: () => now });
  t.after(() => monitor.dispose());
  return {
    monitor,
    advance(ms: number) { now += ms; },
    start(sessionID = "root") {
      monitor.handle(event("session.step.started", `start-${sessionID}`, now,
        { assistantMessageID: sessionID, sessionID, started: now }));
    },
    reasoning(kind: "full" | "summary", sessionID = "root") {
      monitor.handle(event("session.reasoning.started", `reason-${sequence++}`, now, {
        assistantMessageID: sessionID, sessionID, ordinal: 0,
        native: kind === "summary" ? summaryNative : fullNative,
      }));
    },
    delta(delta: string, { type = "session.text.delta", sessionID = "root", at = now, id = `delta-${sequence++}` } = {}) {
      return monitor.handle(event(type, id, at, { assistantMessageID: sessionID, sessionID, delta }));
    },
    summary(...sessions: string[]) { return monitor.summary([], sessions.length ? sessions : ["root"]); },
  };
}

test("provider metadata distinguishes full traces from hidden and summary reasoning", () => {
  assert.equal(reasoningVisibility({ reasoningField: "reasoning_content" }), "full");
  assert.equal(reasoningVisibility({ reasoningField: "reasoning_summary" }), "summary");
  assert.equal(reasoningVisibility({ signature: "thinking-signature" }), "full");
  assert.equal(reasoningVisibility({ reasoningEncryptedContent: "opaque" }), "summary");
  assert.equal(reasoningVisibility({ redactedData: "opaque" }), "summary");
  assert.equal(reasoningVisibility({ thoughtSignature: "google-signature" }), "summary");
  assert.equal(reasoningVisibility({ interactionSignature: "google-signature" }), "summary");
  assert.equal(reasoningVisibility({ reasoningDetails: [{ type: "reasoning.text", text: "trace" }] }), "full");
  assert.equal(reasoningVisibility({ reasoningDetails: [{ type: "reasoning.summary", summary: "heading" }] }), "summary");
  assert.equal(reasoningVisibility({ reasoningDetails: [{ type: "summary", summary: "heading" }] }), "summary");
  assert.equal(reasoningVisibility({ itemId: "rs_1" }), undefined);
});

test("a full reasoning trace continues to count alongside text and tool input", t => {
  const f = delivery(t);
  f.start();
  f.reasoning("full");
  f.delta(text(40), { type: "session.reasoning.delta" });
  f.delta(text(20), { type: "session.reasoning.delta", at: 250 });
  f.delta(text(20), { at: 500 });
  f.delta(text(20), { type: "session.tool.input.delta", at: 750 });
  // Baseline is excluded, then 60 UTF-8 bytes over 750 ms.
  assert.deepEqual(f.summary(), { tps: 20, tpsEstimated: true, ttft: 0 });
});

test("sparse encrypted reasoning summaries never seed live TPS and fall back to history", t => {
  const f = delivery(t);
  const history: UsageMessage[] = [{
    id: "previous", type: "assistant",
    time: { created: 0, firstToken: 100, streamed: 1_100 },
    tokens: { output: 10 }, content: [{ type: "text", text: "answer" }],
  }];
  f.start();
  f.reasoning("summary");
  for (const at of [0, 250, 500]) f.delta("**Investigating the request**", {
    type: "session.reasoning.delta", at,
  });
  assert.deepEqual(f.summary(), { ttft: 0 }, "a summary burst cannot look like generated tokens");
  assert.deepEqual(f.monitor.summary(history, ["root"]),
    { tps: 10, ttft: 50 }, "hidden reasoning falls back to recent history; the summary still supplies TTFT");

  f.delta(text(40), { at: 1_000 });
  f.delta(text(20), { at: 1_250 });
  assert.deepEqual(f.summary(), { ttft: 0 }, "summary bytes cannot satisfy the 80-byte readiness threshold");
  f.delta(text(20), { at: 1_500 });
  // Only the 80 text bytes count: 40 after the baseline over 500 ms.
  assert.deepEqual(f.summary(), { tps: 20, tpsEstimated: true, ttft: 0 });
});

test("a concentrated summary burst is not a baseline for later text", t => {
  const f = delivery(t);
  f.start();
  f.reasoning("summary");
  for (let i = 0; i < 50; i++) f.delta(text(200), { type: "session.reasoning.delta", at: i * 2 });
  f.delta(text(400), { type: "session.reasoning.delta", at: 98 });
  assert.deepEqual(f.summary(), { ttft: 0 });
  f.delta(text(40), { at: 1_000 });
  f.delta(text(20), { at: 1_250 });
  f.delta(text(20), { at: 1_500 });
  assert.deepEqual(f.summary(), { tps: 20, tpsEstimated: true, ttft: 0 });
});

test("hidden reasoning followed by normal output uses history until real delivery resumes", t => {
  const f = delivery(t);
  const history: UsageMessage[] = [{
    id: "previous", type: "assistant",
    time: { created: 0, firstToken: 500, streamed: 1_500 },
    tokens: { output: 20 }, content: [{ type: "text", text: "answer" }],
  }];
  f.start();
  f.reasoning("summary");
  f.advance(2_000);
  assert.deepEqual(f.monitor.summary(history, ["root"]),
    { tps: 20, ttft: 500 }, "no visible trace or text during hidden reasoning");

  f.delta(text(80), { at: 2_000 });
  f.delta(text(20), { type: "session.text.delta", at: 2_250 });
  f.delta(text(20), { type: "session.tool.input.delta", at: 2_500 });
  assert.deepEqual(f.summary(), { tps: 20, tpsEstimated: true, ttft: 2_000 });
});

test("a summary burst after a text stream cannot revive its old smoothing", t => {
  const f = delivery(t);
  const history: UsageMessage[] = [{
    id: "previous", type: "assistant",
    time: { created: 0, streamed: 1_000 }, tokens: { output: 10 },
  }];
  f.start();
  f.delta(text(40));
  f.delta(text(20), { at: 250 });
  f.delta(text(20), { at: 500 });
  assert.equal(f.summary().tps, 20);
  f.advance(5_000);
  f.reasoning("summary");
  for (const at of [5_500, 5_510, 5_520]) f.delta(text(400), { type: "session.reasoning.delta", at });
  assert.deepEqual(f.monitor.summary(history, ["root"]),
    { tps: 10, ttft: 0 }, "the expired text rate is replaced by history");

  f.delta(text(20), { at: 5_760 });
  f.delta(text(20), { at: 6_010 });
  assert.deepEqual(f.summary(), { ttft: 0 }, "pre-summary samples cannot supply a fresh baseline");
  f.delta(text(20), { at: 6_260 });
  assert.deepEqual(f.summary(), { tps: 20, tpsEstimated: true, ttft: 0 });
});

test("completed hidden reasoning uses the full request span while full traces keep delivery timing", () => {
  const base = {
    type: "assistant",
    time: { created: 0, firstToken: 1_000, streamed: 2_000 },
    tokens: { output: 20, reasoning: 30 },
  } as const;
  const full: UsageMessage = { ...base, id: "full",
    content: [{ type: "reasoning", text: "visible trace", native: fullNative }] };
  assert.deepEqual(historicalPerformance([full]), { tps: 50, ttft: 1_000 });

  for (const message of [
    { ...base, id: "encrypted", content: [
      { type: "reasoning", text: "**Summary**", native: summaryNative },
    ] },
    { ...base, id: "summary-details", content: [
      { type: "reasoning", text: "**Summary**", native: { reasoningDetails: [{ type: "reasoning.summary", summary: "**Summary**" }] } },
    ] },
    { ...base, id: "unknown", content: [{ type: "reasoning", text: "unclassified trace" }] },
    { ...base, id: "hidden" },
  ] as UsageMessage[]) {
    assert.deepEqual(historicalPerformance([message]),
      { tps: 25, ttft: 1_000 }, message.id);
  }
});