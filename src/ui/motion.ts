/**
 * Frame-independent tween math for the UI layer.
 *
 * This module deliberately has no Solid or OpenTUI imports so the timing and
 * easing behavior can be tested without a terminal renderer.
 */

export interface Motion {
  /** Advances to absolute frame `time` in milliseconds. False once every field has landed. */
  step(time: number): boolean;
}

/** The OpenTUI `onAnimationTick` binding: present in the OpenTUI shipped with OpenCode 2.3, absent in 2.0.x. */
export type AnimationTick = (
  fps: number | (() => number | undefined),
  callback: (deltaTime: number, ticks: number, time: number) => void,
) => void;

export interface AnimationTickModule {
  onAnimationTick?: unknown;
}

/**
 * Resolves the optional host frame binding without a named ESM import. OpenCode
 * 2.0.x links plugins against an older @opentui/solid that has no
 * `onAnimationTick`, and a named import fails the entire TUI module at link
 * time. A namespace import keeps the plugin loadable so it can degrade instead.
 */
export function animationTickOf(module: AnimationTickModule): AnimationTick | undefined {
  const tick = module.onAnimationTick;
  return typeof tick === "function" ? tick as AnimationTick : undefined;
}

interface TweenState {
  from: number;
  to: number;
  start: number;
  duration: number;
}

/** Clamp to 0..1 and apply ease-out cubic. */
export function motionEase(progress: number): number {
  if (!Number.isFinite(progress)) return progress > 0 ? 1 : 0;
  const clamped = Math.min(1, Math.max(0, progress));
  const inverse = 1 - clamped;
  return 1 - inverse * inverse * inverse;
}

/**
 * Tweens numeric fields independently. A retarget keeps the current rendered
 * value as the new starting point, so frequent updates never jump backwards or
 * restart from the previous target.
 */
export class MotionTween implements Motion {
  private readonly tweens = new Map<string, TweenState>();
  private running = false;

  constructor(private readonly duration = 180) {}

  /** Seeds a field without animating. */
  set(field: string, value: number): void {
    if (!Number.isFinite(value)) return;
    this.tweens.set(field, { from: value, to: value, start: 0, duration: this.duration });
    this.refresh();
  }

  has(field: string): boolean {
    return this.tweens.has(field);
  }

  delete(field: string): void {
    if (this.tweens.delete(field)) this.refresh();
  }

  clear(): void {
    this.tweens.clear();
    this.running = false;
  }

  /** The current internal value at `time`, or undefined when the field is unknown. */
  value(field: string, time: number): number | undefined {
    const tween = this.tweens.get(field);
    return tween ? this.sample(tween, time) : undefined;
  }

  /**
   * True only when `next` differs from the field's stored target. The new tween
   * starts at the current internal value, not at the old target. A first
   * retarget seeds the field and returns false so mounted rows do not animate in.
   */
  retarget(field: string, next: number, time: number): boolean {
    if (!Number.isFinite(next)) return false;
    const current = this.tweens.get(field);
    if (!current) {
      this.tweens.set(field, { from: next, to: next, start: time, duration: this.duration });
      this.refresh();
      return false;
    }
    if (current.to === next) return false;
    this.tweens.set(field, {
      from: this.sample(current, time),
      to: next,
      start: time,
      duration: this.duration,
    });
    this.refresh();
    return true;
  }

  step(time: number): boolean {
    for (const tween of this.tweens.values()) {
      if (time - tween.start >= tween.duration) tween.from = tween.to;
    }
    this.refresh();
    return this.running;
  }

  active(): boolean {
    return this.running;
  }

  /** Jumps every field (or just `field`) to its target and stops animating. */
  snap(field?: string): void {
    if (field === undefined) {
      for (const tween of this.tweens.values()) tween.from = tween.to;
    } else {
      const tween = this.tweens.get(field);
      if (tween) tween.from = tween.to;
    }
    this.refresh();
  }

  private sample(tween: TweenState, time: number): number {
    if (tween.duration <= 0) return tween.to;
    const progress = (time - tween.start) / tween.duration;
    if (progress >= 1) return tween.to;
    if (progress <= 0) return tween.from;
    return tween.from + (tween.to - tween.from) * motionEase(progress);
  }

  private refresh(): void {
    for (const tween of this.tweens.values()) {
      if (tween.from !== tween.to) {
        this.running = true;
        return;
      }
    }
    this.running = false;
  }
}

