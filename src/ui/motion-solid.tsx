import * as opentuiSolid from "@opentui/solid";
import type { AnimationTick } from "./motion.js";
import { animationTickOf } from "./motion.js";
import {
  MOTION_DURATION,
  createMotionClock as createClock,
  createRollingValues as createRolling,
} from "./motion-clock.js";
import type { MotionClock, RollingValues } from "./motion-clock.js";

export { MOTION_DURATION };
export type { MotionClock, RollingValues };

/**
 * Resolve the optional frame ticker once at module load instead of importing
 * `onAnimationTick` by name. OpenCode 2.0.x provides an older @opentui/solid
 * without that export; a named import makes the whole TUI module fail to link,
 * which silently removes every slot it would have rendered.
 */
const animationTick: AnimationTick | undefined = animationTickOf(opentuiSolid);

export function createMotionClock(): MotionClock {
  return createClock(animationTick);
}

export function createRollingValues<K extends string>(
  source: () => Readonly<Partial<Record<K, number>>>,
  clock: MotionClock,
): RollingValues<K> {
  return createRolling(source, clock);
}
