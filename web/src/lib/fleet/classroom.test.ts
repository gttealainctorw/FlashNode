import { describe, expect, it, vi } from 'vitest';
import type { FlashTarget } from '../contracts';
import { attachFleetToClassroom, ClassroomSession, CLASSROOM_CSV_COLUMNS, stageForPhase } from './classroom';
import { parseCsv } from './csv';
import { FleetRunner, type RunOne } from './orchestrator';
import { validateRecipe } from './recipe';

function makeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, tick: (ms: number) => void (t += ms) };
}

const recipe = (() => {
  const r = validateRecipe({ schema: 'flashnode.recipe/1', name: 'Blink 101', firmware: { url: 'https://example.com/fw.bin', sha256: 'a'.repeat(64) }, chips: ['ESP32'] });
  if (!r.ok) throw new Error('fixture');
  return r.recipe;
})();

const target = (n: number): FlashTarget => ({ id: `b${n}`, label: `Mesa ${n}`, chip: 'ESP32', mac: `AA:BB:CC:DD:EE:0${n}` });

function room() {
  const clock = makeClock();
  const s = new ClassroomSession({ name: 'Grupo A', recipe, recipeFingerprint: 'f'.repeat(64), now: clock.now });
  return { s, clock };
}

describe('boards and stages', () => {
  it('adds boards in waiting state', () => {
    const { s } = room();
    const b = s.addBoard(target(1))!;
    expect(b).toMatchObject({ id: 'b1', label: 'Mesa 1', stage: 'waiting', attempts: 0, mac: 'aa:bb:cc:dd:ee:01', chip: 'ESP32' });
    expect(s.boards).toHaveLength(1);
  });

  it('walks waiting -> flashing -> wifi -> testing -> done with timestamps', () => {
    const { s, clock } = room();
    s.addBoard(target(1));
    clock.tick(1000);
    expect(s.setStage('b1', 'flashing')).toBe(true);
    expect(s.get('b1')).toMatchObject({ stage: 'flashing', attempts: 1, startedAt: 1_001_000 });
    clock.tick(5000);
    s.setStage('b1', 'wifi');
    clock.tick(2000);
    s.setStage('b1', 'testing');
    clock.tick(1000);
    expect(s.complete('b1', { testSummary: { passed: 5, failed: 0 } })).toBe(true);
    const b = s.get('b1')!;
    expect(b).toMatchObject({ stage: 'done', finishedAt: 1_009_000, attempts: 1 });
    expect(s.durationOf(b)).toBe(8000);
  });

  it('finished boards only leave their stage through reset', () => {
    const { s } = room();
    s.addBoard(target(1));
    s.setStage('b1', 'flashing');
    s.fail('b1', 'timeout');
    expect(s.setStage('b1', 'flashing')).toBe(false);
    expect(s.get('b1')).toMatchObject({ stage: 'failed', error: 'timeout' });
    expect(s.reset('b1')).toBe(true);
    expect(s.get('b1')).toMatchObject({ stage: 'waiting', attempts: 1 });
    expect(s.get('b1')!.error).toBeUndefined();
    expect(s.setStage('b1', 'flashing')).toBe(true);
    expect(s.get('b1')!.attempts).toBe(2);
    expect(s.setStage('nope', 'flashing')).toBe(false);
  });

  it('re-plugging a finished board (same MAC, new id) keeps its progress', () => {
    const { s } = room();
    s.addBoard(target(1));
    s.complete('b1');
    const again = s.addBoard({ id: 'port-9', label: 'USB', mac: 'aa-bb-cc-dd-ee-01' })!;
    expect(again.id).toBe('port-9');
    expect(again.stage).toBe('done');
    expect(again.label).toBe('Mesa 1');
    expect(s.boards).toHaveLength(1);
    expect(s.get('b1')).toBeUndefined();
  });

  it('sanitises labels and notes, edits info, removes boards, limits the room', () => {
    const { s } = room();
    s.addBoard({ id: 'x', label: '  Ana\u0000 <b>Pérez</b>  '.repeat(10) });
    expect(s.get('x')!.label.length).toBeLessThanOrEqual(80);
    expect(s.get('x')!.label).not.toContain('\u0000');
    s.setNotes('x', 'revisar USB');
    expect(s.get('x')!.notes).toBe('revisar USB');
    s.setNotes('x', '');
    expect(s.get('x')!.notes).toBeUndefined();
    s.setInfo('x', { chip: 'ESP32-S3', mac: 'AA:BB:CC:DD:EE:99' });
    expect(s.get('x')).toMatchObject({ chip: 'ESP32-S3', mac: 'aa:bb:cc:dd:ee:99' });
    expect(s.removeBoard('x')).toBe(true);
    expect(s.removeBoard('x')).toBe(false);
    for (let i = 0; i < 500; i++) s.addBoard({ id: `n${i}`, label: String(i) });
    expect(s.addBoard({ id: 'one-more', label: 'x' })).toBeUndefined();
  });

  it('notifies subscribers', () => {
    const { s } = room();
    const fn = vi.fn();
    const off = s.subscribe(fn);
    s.addBoard(target(1));
    s.setStage('b1', 'flashing');
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    s.complete('b1');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('stats', () => {
  it('derives counts, ratios, durations and completion', () => {
    const { s, clock } = room();
    for (let i = 1; i <= 5; i++) s.addBoard(target(i));
    expect(s.stats()).toMatchObject({ total: 5, progress: 0, complete: false, avgDurationMs: undefined });
    for (const [id, ms] of [['b1', 4000], ['b2', 6000], ['b3', 10_000]] as const) {
      s.setStage(id, 'flashing');
      clock.tick(ms);
      s.complete(id);
    }
    s.setStage('b4', 'flashing');
    s.fail('b4', 'no response');
    s.setStage('b5', 'wifi');
    const st = s.stats();
    expect(st.byStage).toMatchObject({ done: 3, failed: 1, wifi: 1, waiting: 0 });
    expect(st.finished).toBe(4);
    expect(st.progress).toBeCloseTo(0.8);
    expect(st.doneRatio).toBeCloseTo(0.6);
    expect(st.avgDurationMs).toBe(Math.round(20_000 / 3));
    expect(st.medianDurationMs).toBe(6000);
    expect(st.slowest).toEqual({ id: 'b3', durationMs: 10_000 });
    expect(st.active).toBe(1);
    expect(st.complete).toBe(false);
    s.complete('b5');
    expect(s.stats().complete).toBe(true);
  });

  it('computes the median for even counts', () => {
    const { s, clock } = room();
    for (const [i, ms] of [[1, 1000], [2, 3000]] as const) {
      s.addBoard(target(i));
      s.setStage(`b${i}`, 'flashing');
      clock.tick(ms);
      s.complete(`b${i}`);
    }
    expect(s.stats().medianDurationMs).toBe(2000);
    expect(s.stats().avgDurationMs).toBe(2000);
  });

  it('handles an empty room', () => {
    expect(new ClassroomSession().stats()).toMatchObject({ total: 0, progress: 0, doneRatio: 0, complete: false });
  });

  it('finds stuck boards', () => {
    const { s, clock } = room();
    s.addBoard(target(1));
    s.addBoard(target(2));
    s.setStage('b1', 'flashing');
    clock.tick(120_000);
    s.setStage('b2', 'flashing');
    expect(s.stuckBoards(60_000).map((b) => b.id)).toEqual(['b1']);
  });
});

describe('report', () => {
  it('produces the final CSV with injection protection', () => {
    const { s, clock } = room();
    s.addBoard({ ...target(1), label: '=HYPERLINK("http://evil")' });
    s.addBoard(target(2));
    s.addBoard(target(3));
    s.setStage('b1', 'flashing');
    clock.tick(7500);
    s.complete('b1', { testSummary: { passed: 4, failed: 1 } });
    s.setStage('b2', 'flashing');
    s.fail('b2', 'sin respuesta, "reintenta"');
    const rows = parseCsv(s.toCsv());
    expect(rows[0]).toEqual([...CLASSROOM_CSV_COLUMNS]);
    const col = (r: string[], name: (typeof CLASSROOM_CSV_COLUMNS)[number]): string => r[CLASSROOM_CSV_COLUMNS.indexOf(name)]!;
    expect(col(rows[1]!, 'board')).toBe(`'=HYPERLINK("http://evil")`);
    expect(col(rows[1]!, 'result')).toBe('done');
    expect(col(rows[1]!, 'duration_s')).toBe('7.5');
    expect(col(rows[1]!, 'tests_passed')).toBe('4');
    expect(col(rows[1]!, 'firmware')).toBe('Blink 101');
    expect(col(rows[1]!, 'recipe_fingerprint')).toBe('f'.repeat(64));
    expect(col(rows[2]!, 'result')).toBe('failed');
    expect(col(rows[2]!, 'error')).toBe('sin respuesta, "reintenta"');
    expect(col(rows[3]!, 'result')).toBe('waiting');
    expect(col(rows[3]!, 'started_at')).toBe('');
    expect(col(rows[1]!, 'started_at')).toMatch(/^\d{4}-\d\d-\d\dT/);
  });
});

describe('snapshot', () => {
  it('round-trips a session and resets in-progress stages', () => {
    const { s, clock } = room();
    for (let i = 1; i <= 4; i++) s.addBoard(target(i));
    s.setStage('b1', 'flashing');
    clock.tick(3000);
    s.complete('b1', { testSummary: { passed: 2, failed: 0 } });
    s.setStage('b2', 'flashing');
    s.fail('b2', 'boom');
    s.setStage('b3', 'testing');
    s.setNotes('b1', 'ok');
    const restored = ClassroomSession.restore(s.toJson(), { now: clock.now });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    const r = restored.session;
    expect(r.name).toBe('Grupo A');
    expect(r.recipe?.name).toBe('Blink 101');
    expect(r.recipeFingerprint).toBe('f'.repeat(64));
    expect(r.get('b1')).toMatchObject({ stage: 'done', notes: 'ok', testSummary: { passed: 2, failed: 0 } });
    expect(r.get('b2')).toMatchObject({ stage: 'failed', error: 'boom' });
    expect(r.get('b3')?.stage).toBe('waiting');
    expect(r.get('b4')?.stage).toBe('waiting');
    expect(r.boards.map((b) => b.id)).toEqual(['b1', 'b2', 'b3', 'b4']);
  });

  it('rejects garbage without throwing', () => {
    const bad: unknown[] = ['', '{', 'null', '[]', 5, null, {}, { schema: 'x' }, { schema: 'flashnode.classroom/1' }, { schema: 'flashnode.classroom/1', boards: 'x' }];
    for (const input of bad) expect(ClassroomSession.restore(input).ok, JSON.stringify(input)).toBe(false);
    expect(ClassroomSession.restore({ schema: 'flashnode.classroom/1', boards: [], recipe: { schema: 'flashnode.recipe/1' } })).toEqual({ ok: false, reason: 'recipe' });
    expect(ClassroomSession.restore({ schema: 'flashnode.classroom/1', boards: Array.from({ length: 501 }, () => ({})) })).toEqual({ ok: false, reason: 'too_many_boards' });
  });

  it('skips malformed and duplicate boards and clips text', () => {
    const r = ClassroomSession.restore({
      schema: 'flashnode.classroom/1',
      boards: [
        null,
        { id: 'a b', stage: 'done' },
        { id: 'ok1', stage: 'nonsense' },
        { id: 'ok2', stage: 'done', label: 'x'.repeat(500), mac: 'bad', attempts: -3, finishedAt: 'later', notes: 'n'.repeat(5000) },
        { id: 'ok2', stage: 'failed' },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.session.boards).toHaveLength(1);
    const b = r.session.get('ok2')!;
    expect(b.label).toHaveLength(80);
    expect(b.mac).toBeUndefined();
    expect(b.attempts).toBe(0);
    expect(b.finishedAt).toBeUndefined();
    expect(b.notes).toHaveLength(1000);
  });
});

describe('fleet bridge', () => {
  it('stageForPhase', () => {
    expect(stageForPhase('wifi')).toBe('wifi');
    expect(stageForPhase('test')).toBe('testing');
    expect(stageForPhase('testing')).toBe('testing');
    expect(stageForPhase('write')).toBe('flashing');
    expect(stageForPhase(undefined)).toBe('flashing');
  });

  it('follows the runner: done, failed, skipped and cancelled', async () => {
    vi.useFakeTimers();
    try {
      const runOne: RunOne = (t, signal, report) =>
        new Promise((resolve) => {
          report({ phase: 'write', fraction: 0.5 });
          const timer = setTimeout(() => {
            report({ phase: 'wifi' });
            report({ phase: 'test' });
            resolve(t.id === 'b1' ? { status: 'ok', durationMs: 10 } : { status: 'failed', error: 'no ack' });
          }, 100);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            resolve({ status: 'cancelled' });
          });
        });
      const s = new ClassroomSession();
      const targets: FlashTarget[] = [target(1), target(2), { ...target(3), chip: 'ESP32-C3' }, target(4)];
      for (const t of targets) s.addBoard(t);
      const runner = new FleetRunner(runOne, { concurrency: 2, allowedChips: ['ESP32'] });
      const off = attachFleetToClassroom(runner, s);
      const p = runner.run(targets);
      await vi.advanceTimersByTimeAsync(10);
      expect(s.get('b1')!.stage).toBe('flashing');
      expect(s.get('b3')!.stage).toBe('failed'); // skipped: chip not allowed
      expect(s.get('b3')!.error).toBe('chip_not_allowed:ESP32-C3');
      runner.cancelTarget('b4'); // queued -> cancelled -> stays waiting
      await vi.advanceTimersByTimeAsync(500);
      await p;
      expect(s.get('b1')).toMatchObject({ stage: 'done' });
      expect(s.get('b2')).toMatchObject({ stage: 'failed', error: 'no ack' });
      expect(s.get('b4')!.stage).toBe('waiting');
      off();
    } finally {
      vi.useRealTimers();
    }
  });
});
