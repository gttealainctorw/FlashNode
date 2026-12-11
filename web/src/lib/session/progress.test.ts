import { describe, expect, it } from 'vitest';
import { formatEta, formatSpeed, ProgressTracker } from './progress';

describe('ProgressTracker', () => {
  it('reports bytes and a steady speed / ETA', () => {
    const p = new ProgressTracker(1000, 0);
    p.update(0.1, 1000); // 100 B in 1 s
    const s = p.update(0.2, 2000);
    expect(s.bytes).toBe(200);
    expect(s.bytesPerSec).toBeCloseTo(100, 5);
    expect(s.etaSec).toBeCloseTo(8, 5);
  });
  it('has no ETA before two samples', () => {
    const p = new ProgressTracker(1000, 0);
    expect(p.update(0.1, 1000).etaSec).toBeUndefined();
  });
  it('clamps the fraction and finishes with ETA 0', () => {
    const p = new ProgressTracker(500, 0);
    p.update(0.5, 1000);
    const s = p.update(2, 2000);
    expect(s.fraction).toBe(1);
    expect(s.bytes).toBe(500);
    expect(s.etaSec).toBe(0);
  });
  it('ignores zero-time or backwards steps without producing NaN', () => {
    const p = new ProgressTracker(100, 0);
    p.update(0.5, 1000);
    const s = p.update(0.4, 1000);
    expect(Number.isNaN(s.bytesPerSec)).toBe(false);
  });
});

describe('formatting', () => {
  it('formats ETA and speed', () => {
    expect(formatEta(95)).toBe('1:35');
    expect(formatEta(undefined)).toBe('--:--');
    expect(formatEta(5)).toBe('0:05');
    expect(formatSpeed(2048)).toBe('2.0 KiB/s');
    expect(formatSpeed(3 * 1024 * 1024)).toBe('3.00 MiB/s');
    expect(formatSpeed(12)).toBe('12 B/s');
  });
});
