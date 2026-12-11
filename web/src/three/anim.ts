// Small, dependency-free animation helpers (pure, unit-tested).

export type Easing = (t: number) => number;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number): number => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0 || 1));
  return t * t * (3 - 2 * t);
}

export const linear: Easing = (t) => t;
export const easeOutCubic: Easing = (t) => 1 - Math.pow(1 - t, 3);
export const easeInCubic: Easing = (t) => t * t * t;
export const easeInOutCubic: Easing = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutQuart: Easing = (t) => 1 - Math.pow(1 - t, 4);

/** Frame-rate independent exponential approach: reaches ~63 % of the gap after `tau` seconds. */
export function damp(current: number, target: number, tau: number, dt: number): number {
  if (tau <= 0 || dt <= 0) return tau <= 0 ? target : current;
  return target + (current - target) * Math.exp(-dt / tau);
}

/** Wraps an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  const tau = Math.PI * 2;
  let r = a % tau;
  if (r > Math.PI) r -= tau;
  else if (r <= -Math.PI) r += tau;
  return r;
}

/** Shortest signed rotation that takes `current` to `target`. */
export const angleDiff = (target: number, current: number): number => wrapAngle(target - current);

/** A value that eases towards a target over a fixed duration; re-targeting restarts from the current value. */
export class Eased {
  value: number;
  private from: number;
  private to: number;
  private elapsedMs = 0;
  private durationMs = 0;
  private ease: Easing = easeOutCubic;
  private running = false;

  constructor(initial: number) {
    this.value = initial;
    this.from = initial;
    this.to = initial;
  }

  get target(): number {
    return this.to;
  }

  get active(): boolean {
    return this.running;
  }

  set(target: number, durationMs: number, ease: Easing = easeOutCubic): void {
    if (target === this.to && (this.running || this.value === target)) return;
    this.to = target;
    if (durationMs <= 0 || target === this.value) {
      this.snap(target);
      return;
    }
    this.from = this.value;
    this.elapsedMs = 0;
    this.durationMs = durationMs;
    this.ease = ease;
    this.running = true;
  }

  snap(v: number): void {
    this.value = v;
    this.from = v;
    this.to = v;
    this.running = false;
  }

  /** Advances by `dtSec`; returns true while still animating. */
  update(dtSec: number): boolean {
    if (!this.running) return false;
    this.elapsedMs += dtSec * 1000;
    const k = clamp01(this.elapsedMs / this.durationMs);
    if (k >= 1) {
      this.value = this.to;
      this.running = false;
      return false;
    }
    this.value = this.from + (this.to - this.from) * this.ease(k);
    return true;
  }
}
