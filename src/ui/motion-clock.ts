import { createEffect, createSignal, onCleanup } from "solid-js";
import type { Accessor } from "solid-js";
import { MotionTween } from "./motion.js";
import type { AnimationTick, Motion } from "./motion.js";

/** 180 ms is long enough to read a token jump without chasing an 80 ms refresh. */
export const MOTION_DURATION = 180;

/**
 * The Solid primitives this module needs. The default is the real runtime; the
 * seam exists so Node tests can use the browser build of Solid, because Node
 * resolves `solid-js` to the server build where effects never run.
 */
export interface MotionRuntime {
  signal<T>(value: T): readonly [Accessor<T>, (next: T | ((previous: T) => T)) => void];
  effect(run: () => void): void;
  cleanup(run: () => void): void;
}

const solidRuntime: MotionRuntime = {
  signal: value => createSignal(value),
  effect: run => createEffect(run),
  cleanup: run => onCleanup(run),
};

export interface MotionClock {
  /** False when the host has no frame ticker; snapshots then render directly. */
  readonly animated: boolean;
  /** Monotonic time in the renderer's frame domain. */
  now(): number;
  follow(motion: Motion): void;
  release(): void;
}

/**
 * Shares one animation ticker between every motion on a view. The Solid
 * `onAnimationTick` binding registers once; its fps accessor unsubscribes at
 * `undefined`, so an idle panel requests no frames and does not keep redrawing.
 *
 * Older hosts (OpenCode 2.0.x) ship an OpenTUI without the binding. The clock
 * then stays inert so panels still render their current numbers.
 */
export function createMotionClock(tick: AnimationTick | undefined, runtime: MotionRuntime = solidRuntime): MotionClock {
  if (!tick) {
    return { animated: false, now: () => 0, follow() {}, release() {} };
  }

  const [active, setActive] = runtime.signal(false);
  const motions = new Set<Motion>();
  let released = false;

  tick(() => active() ? 60 : undefined, (_deltaTime, _ticks, time) => {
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

  runtime.cleanup(release);
  return { animated: true, now: () => performance.now(), follow, release };
}

export interface RollingValues<K extends string> extends Accessor<Partial<Record<K, number>>> {
  /** Drops all tweens so the next snapshot is shown directly. */
  reset(): void;
}

function normalize<K extends string>(input: Readonly<Partial<Record<K, number>>>): Partial<Record<K, number>> {
  const output: Partial<Record<K, number>> = {};
  for (const key of Object.keys(input) as K[]) {
    const value = input[key];
    if (value !== undefined && Number.isFinite(value)) output[key] = value;
  }
  return output;
}

/** The latest snapshot, rounded for display when the host cannot animate. */
export function directValues<K extends string>(input: Readonly<Partial<Record<K, number>>>): Partial<Record<K, number>> {
  const next = normalize(input);
  const output: Partial<Record<K, number>> = {};
  for (const key of Object.keys(next) as K[]) output[key] = Math.round(next[key]!);
  return output;
}

/**
 * Tweens a numeric snapshot and exposes rounded values as a Solid signal.
 *
 * The first snapshot seeds the fields and is displayed immediately; it is not
 * an entrance animation. Later changes retarget from the current internal value.
 * A snapshot with no numeric fields (for example, a session switch that resets
 * the controller to `loading`) clears the tweens so the next ready snapshot is
 * shown directly rather than rolling in from the previous session.
 *
 * Without a host ticker the signal tracks the snapshot directly: statistics
 * still update, they simply do not roll between frames.
 */
export function createRollingValues<K extends string>(
  source: () => Readonly<Partial<Record<K, number>>>,
  clock: MotionClock,
  runtime: MotionRuntime = solidRuntime,
): RollingValues<K> {
  const [values, setValues] = runtime.signal<Partial<Record<K, number>>>({});

  if (!clock.animated) {
    const reset = () => setValues(() => ({}));
    runtime.effect(() => setValues(() => directValues(source())));
    return Object.assign(values, { reset });
  }

  const tween = new MotionTween(MOTION_DURATION);
  const known = new Set<K>();
  let primed = false;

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

  runtime.effect(() => {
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