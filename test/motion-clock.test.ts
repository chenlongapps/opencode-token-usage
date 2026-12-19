import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type * as Solid from "solid-js";
import { animationTickOf } from "../src/ui/motion.js";
import type { AnimationTick } from "../src/ui/motion.js";
import { createMotionClock, createRollingValues } from "../src/ui/motion-clock.js";
import type { MotionRuntime } from "../src/ui/motion-clock.js";

// Node resolves `solid-js` to its server build, where effects never run. The
// browser build is the same reactive core without a DOM dependency.
const solid = createRequire(import.meta.url)("solid-js/dist/solid.cjs") as typeof Solid;
const runtime: MotionRuntime = {
  signal: value => solid.createSignal(value),
  effect: run => solid.createComputed(run),
  cleanup: run => solid.onCleanup(run),
};

test("a missing or malformed host ticker resolves to undefined", () => {
  assert.equal(animationTickOf({}), undefined);
  assert.equal(animationTickOf({ onAnimationTick: undefined }), undefined);
  assert.equal(animationTickOf({ onAnimationTick: "not a function" }), undefined);
  const tick = () => {};
  assert.equal(animationTickOf({ onAnimationTick: tick }), tick);
});

test("without a host ticker snapshots render directly and never subscribe", () => {
  solid.createRoot(dispose => {
    const clock = createMotionClock(animationTickOf({}), runtime);
    assert.equal(clock.animated, false);
    const [source, setSource] = solid.createSignal<{ total: number; steps: number }>({ total: 10, steps: 1 });
    const rolled = createRollingValues(source, clock, runtime);
    assert.deepEqual(rolled(), { total: 10, steps: 1 });

    setSource({ total: 120, steps: 2 });
    assert.deepEqual(rolled(), { total: 120, steps: 2 }, "later statistics appear without a frame");

    clock.follow({ step: () => { throw new Error("an inert clock must not share a ticker"); } });
    rolled.reset();
    assert.deepEqual(rolled(), {}, "a reset clears the snapshot until the source reports again");
    dispose();
  });
});

test("a host ticker rolls changes and releases frames once every field lands", () => {
  solid.createRoot(dispose => {
    let rate: (() => number | undefined) | undefined;
    let frame: ((deltaTime: number, ticks: number, time: number) => void) | undefined;
    const hostTick: AnimationTick = (fps, callback) => {
      rate = typeof fps === "function" ? fps : () => fps;
      frame = callback;
    };
    const clock = createMotionClock(animationTickOf({ onAnimationTick: hostTick }), runtime);
    assert.equal(clock.animated, true);
    assert.equal(rate?.(), undefined, "an idle panel requests no frames");

    const [source, setSource] = solid.createSignal<{ total: number }>({ total: 0 });
    const rolled = createRollingValues(source, clock, runtime);
    assert.deepEqual(rolled(), { total: 0 });
    assert.equal(rate?.(), undefined, "the first snapshot does not animate");

    const started = performance.now();
    setSource({ total: 100 });
    assert.equal(rate?.(), 60, "a changed snapshot starts the shared ticker");

    frame!(16, 1, started + 90);
    const midway = rolled().total;
    assert.ok(midway !== undefined && midway > 0 && midway < 100, `frame value ${midway}`);

    frame!(16, 2, started + 500);
    assert.equal(rolled().total, 100);
    assert.equal(rate?.(), undefined, "the ticker unsubscribes after the last field lands");
    dispose();
  });
});

test("disposing a view mid-roll stops frames and ignores late callbacks", () => {
  solid.createRoot(dispose => {
    let rate: (() => number | undefined) | undefined;
    let frame: ((deltaTime: number, ticks: number, time: number) => void) | undefined;
    const clock = createMotionClock((fps, callback) => {
      rate = typeof fps === "function" ? fps : () => fps;
      frame = callback;
    }, runtime);
    const motion = { step: () => assert.fail("disposed motion received a frame") };
    clock.follow(motion);
    assert.equal(rate?.(), 60);
    dispose();
    assert.equal(rate?.(), undefined);
    clock.follow(motion);
    assert.equal(rate?.(), undefined);
    frame!(16, 1, performance.now());
  });
});

test("a session switch reset is shown directly instead of rolling backwards", () => {
  solid.createRoot(dispose => {
    let frame: ((deltaTime: number, ticks: number, time: number) => void) | undefined;
    const hostTick: AnimationTick = (_fps, callback) => { frame = callback; };
    const clock = createMotionClock(animationTickOf({ onAnimationTick: hostTick }), runtime);
    const [source, setSource] = solid.createSignal<{ total: number }>({ total: 40 });
    const rolled = createRollingValues(source, clock, runtime);
    assert.deepEqual(rolled(), { total: 40 });

    rolled.reset();
    assert.deepEqual(rolled(), {});
    const started = performance.now();
    setSource({ total: 10 });
    assert.deepEqual(rolled(), { total: 10 }, "the next session seeds without a tween");
    assert.equal(rolled().total, 10);
    frame?.(16, 1, started + 90);
    assert.equal(rolled().total, 10);
    dispose();
  });
});