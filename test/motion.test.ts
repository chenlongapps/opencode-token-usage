import assert from "node:assert/strict";
import { test } from "node:test";
import { MotionTween, motionEase } from "../src/ui/motion.js";

test("motionEase clamps and eases out", () => {
  assert.equal(motionEase(-1), 0);
  assert.equal(motionEase(0), 0);
  assert.equal(motionEase(1), 1);
  assert.equal(motionEase(2), 1);
  assert.equal(motionEase(Number.NaN), 0);
  assert.equal(motionEase(0.5), 0.875);
  assert.ok(motionEase(0.25) > 0.25);
});

test("a first retarget seeds a field without animating", () => {
  const tween = new MotionTween(180);
  assert.equal(tween.retarget("total", 120, 0), false);
  assert.equal(tween.value("total", 0), 120);
  assert.equal(tween.active(), false);
  assert.equal(tween.step(0), false);
});

test("retargeting the same target does not restart the tween", () => {
  const tween = new MotionTween(180);
  tween.set("total", 0);
  assert.equal(tween.retarget("total", 100, 0), true);
  const before = tween.value("total", 45);
  assert.equal(tween.retarget("total", 100, 45), false);
  assert.equal(tween.value("total", 45), before);
  assert.equal(tween.step(90), true);
});

test("intermediate frames stay strictly between the old and new value", () => {
  const tween = new MotionTween(180);
  tween.set("total", 0);
  tween.retarget("total", 100, 0);
  for (const time of [10, 45, 90, 135]) {
    const value = tween.value("total", time);
    assert.ok(value !== undefined && value > 0 && value < 100, `${time}ms value ${value}`);
  }
  assert.equal(tween.step(180), false);
  assert.equal(tween.value("total", 180), 100);
});

test("a mid-flight retarget starts from the current internal value", () => {
  const tween = new MotionTween(180);
  tween.set("total", 0);
  tween.retarget("total", 100, 0);
  const current = tween.value("total", 90);
  assert.ok(current !== undefined && current > 0 && current < 100);

  assert.equal(tween.retarget("total", 200, 90), true);
  assert.equal(tween.value("total", 90), current);
  const midway = tween.value("total", 180);
  assert.ok(midway !== undefined && midway > current && midway < 200);
  assert.equal(tween.step(270), false);
  assert.equal(tween.value("total", 270), 200);
});

test("snap lands every field exactly on its target and stops", () => {
  const tween = new MotionTween(180);
  tween.set("input", 0);
  tween.set("total", 0);
  tween.retarget("input", 50, 0);
  tween.retarget("total", 100, 0);
  tween.snap();
  assert.equal(tween.value("input", 0), 50);
  assert.equal(tween.value("total", 0), 100);
  assert.equal(tween.active(), false);
  assert.equal(tween.step(0), false);
});

test("fields step independently and the tween stops after the last one", () => {
  const tween = new MotionTween(180);
  tween.set("a", 0);
  tween.set("b", 0);
  tween.retarget("a", 10, 0);
  assert.equal(tween.step(90), true);
  tween.retarget("b", 10, 100);
  assert.equal(tween.step(180), true);
  assert.equal(tween.step(280), false);
  assert.equal(tween.value("a", 280), 10);
  assert.equal(tween.value("b", 280), 10);
});

