/** Turns "fraction done" reports into bytes, speed (smoothed) and ETA for the progress bar. Pure. */

export interface ProgressSnapshot {
  readonly fraction: number;
  readonly bytes: number;
  readonly totalBytes: number;
  readonly bytesPerSec: number;
  readonly etaSec: number | undefined;
}

export class ProgressTracker {
  private rate = 0;
  private lastTime: number;
  private lastBytes = 0;
  private samples = 0;
  private readonly smoothing: number;

  constructor(
    readonly totalBytes: number,
    startTime: number,
    smoothing = 0.25,
  ) {
    this.lastTime = startTime;
    this.smoothing = smoothing;
  }

  /** `fraction` is 0..1 of the whole job. `now` in milliseconds. */
  update(fraction: number, now: number): ProgressSnapshot {
    const f = Math.min(1, Math.max(0, fraction));
    const bytes = Math.round(f * this.totalBytes);
    const dt = (now - this.lastTime) / 1000;
    if (dt > 0 && bytes >= this.lastBytes) {
      const instant = (bytes - this.lastBytes) / dt;
      this.rate = this.samples === 0 ? instant : this.rate + this.smoothing * (instant - this.rate);
      this.samples++;
      this.lastTime = now;
      this.lastBytes = bytes;
    }
    const remaining = this.totalBytes - bytes;
    const etaSec = this.samples >= 2 && this.rate > 0 ? remaining / this.rate : f >= 1 ? 0 : undefined;
    return { fraction: f, bytes, totalBytes: this.totalBytes, bytesPerSec: this.rate, etaSec };
  }
}

/** `95 s` -> `1:35`; `undefined` -> `--:--`. */
export function formatEta(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds)) return '--:--';
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MiB/s`;
  if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(1)} KiB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}
