import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlashTarget, TargetOutcome } from '../contracts';
import { clampConcurrency, FleetRunner, parseSkipReason, summarizeStatuses, type FleetEvent, type RunOne } from './orchestrator';

const target = (n: number, chip: string | undefined = 'ESP32'): FlashTarget => ({ id: `t${n}`, label: `Board ${n}`, chip, mac: `aa:bb:cc:dd:ee:0${n}` });

/** A fake board job: takes `ms` of (fake) time, reports progress, honours the abort signal. */
function job(ms: number, result: (t: FlashTarget) => TargetOutcome = () => ({ status: 'ok', durationMs: ms })): RunOne {
  return (t, signal, report) =>
    new Promise<TargetOutcome>((resolve) => {
      report({ fraction: 0, phase: 'write' });
      const timer = setTimeout(() => {
        report({ fraction: 1 });
        resolve(result(t));
      }, ms);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve({ status: 'cancelled' });
      });
    });
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('clampConcurrency', () => {
  it('limits to 1..8', () => {
    expect(clampConcurrency(0)).toBe(1);
    expect(clampConcurrency(-3)).toBe(1);
    expect(clampConcurrency(NaN)).toBe(1);
    expect(clampConcurrency(3.9)).toBe(3);
    expect(clampConcurrency(99)).toBe(8);
  });
});

describe('FleetRunner scheduling', () => {
  it('runs everything with the configured concurrency and reports the summary', async () => {
    let active = 0;
    let peak = 0;
    const runOne: RunOne = async (t, signal, report) => {
      active++;
      peak = Math.max(peak, active);
      const out = await job(1000)(t, signal, report);
      active--;
      return out;
    };
    const runner = new FleetRunner(runOne, { concurrency: 2 });
    const p = runner.run([1, 2, 3, 4, 5].map((n) => target(n)));
    await vi.advanceTimersByTimeAsync(1);
    expect(runner.summary.running).toBe(2);
    expect(runner.summary.queued).toBe(3);
    await vi.advanceTimersByTimeAsync(3000);
    const summary = await p;
    expect(peak).toBe(2);
    expect(summary).toMatchObject({ total: 5, ok: 5, failed: 0, skipped: 0, cancelled: 0, queued: 0, running: 0, finished: true, progress: 1 });
    expect(summary.busyMs).toBe(5000);
    expect(summary.totalMs).toBeGreaterThanOrEqual(3000);
    expect(summary.totalMs).toBeLessThan(3100); // 5 jobs / 2 lanes = 3 rounds
    expect(runner.running).toBe(false);
  });

  it('concurrency 1 is strictly sequential, 8 runs up to 8 at once', async () => {
    for (const [n, expected] of [[1, 1], [8, 8]] as const) {
      let active = 0;
      let peak = 0;
      const runOne: RunOne = async (t, s, r) => {
        active++;
        peak = Math.max(peak, active);
        const out = await job(100)(t, s, r);
        active--;
        return out;
      };
      const runner = new FleetRunner(runOne, { concurrency: n });
      const p = runner.run(Array.from({ length: 10 }, (_, i) => target(i)));
      await vi.advanceTimersByTimeAsync(2000);
      await p;
      expect(peak).toBe(expected);
    }
  });

  it('can change the concurrency while running', async () => {
    const runner = new FleetRunner(job(1000), { concurrency: 1 });
    const p = runner.run([1, 2, 3, 4].map((n) => target(n)));
    await vi.advanceTimersByTimeAsync(10);
    expect(runner.summary.running).toBe(1);
    runner.setConcurrency(3);
    expect(runner.concurrency).toBe(3);
    expect(runner.summary.running).toBe(3);
    await vi.advanceTimersByTimeAsync(5000);
    expect((await p).ok).toBe(4);
  });

  it('handles an empty run and duplicate ids', async () => {
    const runner = new FleetRunner(job(10));
    expect((await runner.run([])).total).toBe(0);
    expect(() => runner.run([target(1), target(1)])).toThrow(/Duplicate/);
  });

  it('refuses a second run while one is in progress', async () => {
    const runner = new FleetRunner(job(100));
    const p = runner.run([target(1)]);
    expect(() => runner.run([target(2)])).toThrow(/in progress/);
    expect(() => runner.retryFailed()).toThrow(/in progress/);
    await vi.advanceTimersByTimeAsync(200);
    await p;
  });
});

describe('outcomes', () => {
  it('keeps failures, and turns thrown errors and rejections into failed', async () => {
    const runOne: RunOne = (t, signal, report) => {
      if (t.id === 't1') return job(10, () => ({ status: 'failed', error: 'no response' }))(t, signal, report);
      if (t.id === 't2') return Promise.reject(new Error('port lost'));
      if (t.id === 't3') throw new Error('sync boom');
      return job(10)(t, signal, report);
    };
    const runner = new FleetRunner(runOne, { concurrency: 4 });
    const p = runner.run([1, 2, 3, 4].map((n) => target(n)));
    await vi.advanceTimersByTimeAsync(100);
    const s = await p;
    expect(s).toMatchObject({ ok: 1, failed: 3 });
    expect(runner.statusOf('t2')!.outcome).toEqual({ status: 'failed', error: 'port lost' });
    expect(runner.statusOf('t3')!.outcome).toEqual({ status: 'failed', error: 'sync boom' });
  });

  it('skips chips the recipe does not allow, without starting them', async () => {
    const started: string[] = [];
    const runOne: RunOne = (t, s, r) => {
      started.push(t.id);
      return job(10)(t, s, r);
    };
    const runner = new FleetRunner(runOne, { concurrency: 4, allowedChips: ['ESP32-S3'] });
    const p = runner.run([target(1, 'ESP32-S3'), target(2, 'ESP32'), { ...target(3), chip: undefined }]);
    await vi.advanceTimersByTimeAsync(100);
    const s = await p;
    expect(started).toEqual(['t1']);
    expect(s).toMatchObject({ ok: 1, skipped: 2, failed: 0 });
    expect(runner.statusOf('t2')!.outcome).toEqual({ status: 'skipped', reason: 'chip_not_allowed:ESP32' });
    expect(runner.statusOf('t3')!.outcome).toEqual({ status: 'skipped', reason: 'chip_unknown' });
    expect(parseSkipReason('chip_not_allowed:ESP32-C3')).toEqual({ code: 'chip_not_allowed', arg: 'ESP32-C3' });
    expect(parseSkipReason('chip_unknown')).toEqual({ code: 'chip_unknown' });
  });
});

describe('cancel', () => {
  it('global cancel aborts running targets (each with its own signal) and cancels the queue', async () => {
    const signals: AbortSignal[] = [];
    const runOne: RunOne = (t, signal, report) => {
      signals.push(signal);
      return job(10_000)(t, signal, report);
    };
    const runner = new FleetRunner(runOne, { concurrency: 2 });
    const p = runner.run([1, 2, 3, 4].map((n) => target(n)));
    await vi.advanceTimersByTimeAsync(100);
    expect(signals).toHaveLength(2);
    expect(signals[0]).not.toBe(signals[1]);
    runner.cancel();
    expect(signals.every((s) => s.aborted)).toBe(true);
    const s = await p;
    expect(s).toMatchObject({ cancelled: 4, ok: 0, queued: 0, running: 0 });
    expect(signals).toHaveLength(2); // the queued ones never started
  });

  it('an external AbortSignal cancels the run', async () => {
    const ac = new AbortController();
    const runner = new FleetRunner(job(10_000), { concurrency: 1 });
    const p = runner.run([target(1), target(2)], ac.signal);
    await vi.advanceTimersByTimeAsync(10);
    ac.abort();
    expect(await p).toMatchObject({ cancelled: 2 });
  });

  it('an already-aborted signal starts nothing', async () => {
    const ac = new AbortController();
    ac.abort();
    const fn = vi.fn(job(10));
    const runner = new FleetRunner(fn);
    expect(await runner.run([target(1)], ac.signal)).toMatchObject({ cancelled: 1 });
    expect(fn).not.toHaveBeenCalled();
  });

  it('cancelTarget affects only that board', async () => {
    const runner = new FleetRunner(job(1000), { concurrency: 2 });
    const p = runner.run([1, 2, 3].map((n) => target(n)));
    await vi.advanceTimersByTimeAsync(10);
    runner.cancelTarget('t1'); // running
    runner.cancelTarget('t3'); // queued
    runner.cancelTarget('nope');
    await vi.advanceTimersByTimeAsync(2000);
    const s = await p;
    expect(s).toMatchObject({ ok: 1, cancelled: 2 });
    expect(runner.statusOf('t2')!.state).toBe('ok');
  });

  it('cancel without a run is a no-op', () => {
    expect(() => new FleetRunner(job(1)).cancel()).not.toThrow();
  });

  it('does not leave abort listeners on the external signal', async () => {
    const ac = new AbortController();
    const add = vi.spyOn(ac.signal, 'addEventListener');
    const remove = vi.spyOn(ac.signal, 'removeEventListener');
    const runner = new FleetRunner(job(10));
    const p = runner.run([target(1)], ac.signal);
    await vi.advanceTimersByTimeAsync(50);
    await p;
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

describe('retryFailed', () => {
  it('re-runs only failed targets and keeps the rest', async () => {
    const attempts: Record<string, number> = {};
    const runOne: RunOne = (t, s, r) => {
      attempts[t.id] = (attempts[t.id] ?? 0) + 1;
      return job(10, () => (t.id === 't2' && attempts[t.id] === 1 ? { status: 'failed', error: 'flaky' } : { status: 'ok', durationMs: 10 }))(t, s, r);
    };
    const runner = new FleetRunner(runOne, { concurrency: 3, allowedChips: ['ESP32'] });
    const first = runner.run([target(1), target(2), target(3, 'ESP32-C3')]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toMatchObject({ ok: 1, failed: 1, skipped: 1 });
    const second = runner.retryFailed();
    await vi.advanceTimersByTimeAsync(100);
    const s = await second;
    expect(s).toMatchObject({ total: 3, ok: 2, failed: 0, skipped: 1 });
    expect(attempts).toEqual({ t1: 1, t2: 2 });
    expect(runner.statusOf('t2')!.attempts).toBe(2);
  });

  it('is a no-op (and does not hang) when nothing failed', async () => {
    const runner = new FleetRunner(job(10));
    const p = runner.run([target(1)]);
    await vi.advanceTimersByTimeAsync(50);
    await p;
    expect((await runner.retryFailed()).ok).toBe(1);
  });

  it('can include cancelled targets', async () => {
    const runner = new FleetRunner(job(1000), { concurrency: 1 });
    const p = runner.run([target(1), target(2)]);
    await vi.advanceTimersByTimeAsync(10);
    runner.cancel();
    await p;
    const retry = runner.retryFailed(undefined, { includeCancelled: true });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await retry).toMatchObject({ ok: 2 });
  });
});

describe('events', () => {
  it('emits ordered per-target events and progress', async () => {
    const runner = new FleetRunner(job(500), { concurrency: 1 });
    const events: FleetEvent[] = [];
    const unsubscribe = runner.subscribe((e) => events.push(e));
    const p = runner.run([target(1)]);
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    expect(events.map((e) => e.type)).toEqual(['run-started', 'queued', 'started', 'progress', 'progress', 'finished', 'run-finished']);
    const progress = events.filter((e): e is Extract<FleetEvent, { type: 'progress' }> => e.type === 'progress');
    expect(progress[0]!.status.phase).toBe('write');
    expect(progress[1]!.status.fraction).toBe(1);
    unsubscribe();
    const before = events.length;
    const p2 = runner.run([target(2)]);
    await vi.advanceTimersByTimeAsync(1000);
    await p2;
    expect(events).toHaveLength(before);
  });

  it('survives throwing listeners and clamps/ignores bad progress', async () => {
    const reports: unknown[] = [];
    const runOne: RunOne = async (_t, _s, report) => {
      report({ fraction: 5 });
      report({ fraction: -2 });
      report({ fraction: NaN });
      report({ message: 'hola' });
      return { status: 'ok', durationMs: 1 };
    };
    const runner = new FleetRunner(runOne);
    runner.subscribe(() => {
      throw new Error('ui bug');
    });
    runner.subscribe((e) => {
      if (e.type === 'progress') reports.push(e.status.fraction);
    });
    const p = runner.run([target(1)]);
    await vi.advanceTimersByTimeAsync(10);
    expect((await p).ok).toBe(1);
    expect(reports).toEqual([1, 0, 0, 0]);
  });

  it('ignores progress reported after the outcome', async () => {
    let late: (() => void) | undefined;
    const runOne: RunOne = async (_t, _s, report) => {
      late = () => report({ fraction: 0.2 });
      return { status: 'failed', error: 'x' };
    };
    const runner = new FleetRunner(runOne);
    const p = runner.run([target(1)]);
    await vi.advanceTimersByTimeAsync(10);
    await p;
    late!();
    expect(runner.statusOf('t1')!.state).toBe('failed');
    expect(runner.statusOf('t1')!.fraction).toBe(0);
  });
});

describe('summarizeStatuses', () => {
  it('computes overall progress including running fractions', () => {
    const t = target(1);
    const s = summarizeStatuses(
      [
        { target: t, state: 'ok', fraction: 1, attempts: 1, outcome: { status: 'ok', durationMs: 400 } },
        { target: t, state: 'running', fraction: 0.5, attempts: 1 },
        { target: t, state: 'queued', fraction: 0, attempts: 0 },
        { target: t, state: 'failed', fraction: 0.3, attempts: 1 },
      ],
      999,
    );
    expect(s.progress).toBeCloseTo((1 + 0.5 + 0 + 1) / 4);
    expect(s).toMatchObject({ total: 4, ok: 1, running: 1, queued: 1, failed: 1, busyMs: 400, totalMs: 999, finished: false });
  });
});
