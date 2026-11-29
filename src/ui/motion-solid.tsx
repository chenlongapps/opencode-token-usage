import { onAnimationTick } from "@opentui/solid";
import { createEffect, createSignal, onCleanup } from "solid-js";
import type { Accessor } from "solid-js";
import { MotionTween } from "./motion.js";
import type { Motion } from "./motion.js";

/** 180 ms is long enough to read a token jump without chasing an 80 ms refresh. */
export const MOTION_DURATION = 180;

export interface MotionClock {
  /** Monotonic time in the renderer's frame domain. */
  now(): number;
  follow(motion: Motion): void;
  release(): void;
}

/**
 * Shares one animation ticker between every motion on a view. The Solid
 * `onAnimationTick` binding registers once; its fps accessor unsubscribes at
 * `undefined`, so an idle panel requests no frames and does not keep redrawing.
 */
export function createMotionClock(): MotionClock {
  const [active, setActive] = createSignal(false);
  const motions = new Set<Motion>();
  let released = false;

  onAnimationTick(() => active() ? 60 : undefined, (_deltaTime, _ticks, time) => {
    for (const motion of [...motions]) {
      if (!motion.step(time)) motions.delete(motion);
    }
    if (motions.size === 0) setActive(false);
  });

  const follow = (motion: Motion) => {
    if (released) return;
    motions.add(motion);
    if (!active()) setActive(true);
  };

  const release = () => {
    if (released) return;
    released = true;
    motions.clear();
    setActive(false);
  };

  onCleanup(release);
  return { now: () => performance.now(), follow, release };
}

export interface RollingValues<K extends string> extends Accessor<Partial<Record<K, number>>> {
  /** Drops all tweens so the next snapshot is shown directly. */
  reset(): void;
}

/**
 * Tweens a numeric snapshot and exposes rounded values as a Solid signal.
 *
 * The first snapshot seeds the fields and is displayed immediately; it is not
 * an entrance animation. Later changes retarget from the current internal value.
 * A snapshot with no numeric fields (for example, a session switch that resets
 * the controller to `loading`) clears the tweens so the next ready snapshot is
 * shown directly rather than rolling in from the previous session.
 */
export function createRollingValues<K extends string>(
  source: () => Readonly<Partial<Record<K, number>>>,
  clock: MotionClock,
): RollingValues<K> {
  const [values, setValues] = createSignal<Partial<Record<K, number>>>({});
  const tween = new MotionTween(MOTION_DURATION);
  const known = new Set<K>();
  let primed = false;

  const normalize = (input: Readonly<Partial<Record<K, number>>>): Partial<Record<K, number>> => {
    const output: Partial<Record<K, number>> = {};
    for (const key of Object.keys(input) as K[]) {
      const value = input[key];
      if (value !== undefined && Number.isFinite(value)) output[key] = value;
    }
    return output;
  };

  const write = (time: number): void => {
    const output: Partial<Record<K, number>> = {};
    for (const key of known) {
      const value = tween.value(key, time);
      if (value !== undefined) output[key] = Math.round(value);
    }
    setValues(() => output);
  };

  const motion: Motion = {
    step(time) {
      const active = tween.step(time);
      write(time);
      return active;
    },
  };

  const reset = () => {
    known.clear();
    tween.clear();
    primed = false;
    setValues(() => ({}));
  };

  createEffect(() => {
    const next = normalize(source());
    const keys = Object.keys(next) as K[];
    const now = clock.now();

    if (keys.length === 0) {
      reset();
      return;
    }

    if (!primed) {
      tween.clear();
      known.clear();
      for (const key of keys) {
        tween.set(key, next[key]!);
        known.add(key);
      }
      primed = true;
      write(now);
      return;
    }

    let changed = false;

    for (const key of keys) {
      const value = next[key]!;
      if (!known.has(key)) {
        // A row that appears after the first snapshot is shown directly.
        tween.set(key, value);
        known.add(key);
        changed = true;
      } else if (tween.retarget(key, value, now)) {
        changed = true;
      }
    }

    for (const key of [...known]) {
      if (next[key] === undefined) {
        known.delete(key);
        tween.delete(key);
        changed = true;
      }
    }

    if (!changed) return;
    write(now);
    if (tween.active()) clock.follow(motion);
  });

  return Object.assign(values, { reset });
}
