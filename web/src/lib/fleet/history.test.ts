import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';
import {
  FlashHistory,
  filterRecords,
  HISTORY_CSV_COLUMNS,
  HISTORY_MIGRATIONS,
  HISTORY_DB_VERSION,
  MemoryHistoryStore,
  normalizeMac,
  normalizeRecord,
  pendingMigrations,
  recordFromOutcome,
  type HistoryRecord,
  type NewHistoryRecord,
} from './history';

const SHA = 'ab'.repeat(32);
let counter = 0;
const make = (over: Partial<NewHistoryRecord> = {}): NewHistoryRecord => ({
  mac: 'AA:BB:CC:DD:EE:01',
  chip: 'ESP32',
  firmwareName: 'MicroPython v1.24.0',
  firmwareSha256: SHA,
  source: 'catalog',
  startedAt: Date.UTC(2026, 11, 10, 10, 0, 0) + counter++ * 1000,
  durationMs: 12_300,
  outcome: 'ok',
  ...over,
});

const newHistory = (maxRecords?: number) => {
  let n = 0;
  return new FlashHistory(new MemoryHistoryStore(), { newId: () => `id-${++n}`, ...(maxRecords ? { maxRecords } : {}) });
};

describe('normalizeMac', () => {
  it('canonicalises spellings', () => {
    for (const s of ['AA:BB:CC:DD:EE:FF', 'aa-bb-cc-dd-ee-ff', 'aabbccddeeff', 'AABB.CCDD.EEFF', ' aa:bb:cc:dd:ee:ff ']) {
      expect(normalizeMac(s), s).toBe('aa:bb:cc:dd:ee:ff');
    }
  });
  it('rejects the rest', () => {
    for (const s of ['', 'aa:bb', 'aa:bb:cc:dd:ee:ff:00', 'zz:bb:cc:dd:ee:ff', 'aa:bb:cc:dd:ee:fg', undefined, null]) expect(normalizeMac(s), String(s)).toBeUndefined();
  });
});

describe('normalizeRecord', () => {
  const good = { id: 'a1', mac: 'AA-BB-CC-DD-EE-FF', chip: 'ESP32', firmwareName: 'x', source: 'catalog', startedAt: 1000, durationMs: 5, outcome: 'ok' };
  it('cleans a valid record', () => {
    expect(normalizeRecord(good)).toEqual({ id: 'a1', mac: 'aa:bb:cc:dd:ee:ff', chip: 'ESP32', firmwareName: 'x', source: 'catalog', startedAt: 1000, durationMs: 5, outcome: 'ok' });
  });
  it('rejects unusable records', () => {
    for (const bad of [null, 1, 'x', [], {}, { ...good, id: '' }, { ...good, id: 'a b' }, { ...good, outcome: 'maybe' }, { ...good, startedAt: -1 }, { ...good, startedAt: NaN }, { ...good, startedAt: 1e20 }, { ...good, startedAt: '5' }]) {
      expect(normalizeRecord(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
  it('drops bad optional fields and clips text', () => {
    const r = normalizeRecord({ ...good, mac: 'nope', firmwareSha256: 'xyz', recipeFingerprint: 5, source: 'weird', notes: 'n'.repeat(5000), error: 'e\u0000rr', durationMs: -5, testSummary: { passed: 'a' } })!;
    expect(r.mac).toBe('');
    expect(r.firmwareSha256).toBeUndefined();
    expect(r.recipeFingerprint).toBeUndefined();
    expect(r.source).toBe('file');
    expect(r.notes).toHaveLength(2000);
    expect(r.error).toBe('err');
    expect(r.durationMs).toBe(0);
    expect(r.testSummary).toBeUndefined();
  });
  it('keeps a valid test summary', () => {
    expect(normalizeRecord({ ...good, testSummary: { passed: 4, failed: 1, skipped: 2, text: 'I2C ok' } })!.testSummary).toEqual({ passed: 4, failed: 1, skipped: 2, text: 'I2C ok' });
  });
});

describe('FlashHistory', () => {
  it('records, normalises and reads back', async () => {
    const h = newHistory();
    const r = await h.record(make({ mac: 'aa-bb-cc-dd-ee-01' }));
    expect(r.id).toBe('id-1');
    expect(r.mac).toBe('aa:bb:cc:dd:ee:01');
    expect(await h.get('id-1')).toEqual(r);
    expect(await h.count()).toBe(1);
    await expect(h.record(make({ outcome: 'bogus' as never }))).rejects.toThrow();
  });

  it('queries by MAC in any spelling, newest first', async () => {
    const h = newHistory();
    await h.record(make());
    await h.record(make({ mac: 'AA:BB:CC:DD:EE:02' }));
    await h.record(make());
    const list = await h.query({ mac: 'aabbccddee01' });
    expect(list.map((r) => r.id)).toEqual(['id-3', 'id-1']);
    expect(await h.query({ mac: 'garbage' })).toEqual([]);
    expect((await h.query({ mac: 'AA:BB:CC:DD:EE:01', order: 'asc' })).map((r) => r.id)).toEqual(['id-1', 'id-3']);
    expect(await h.query({ limit: 2 })).toHaveLength(2);
  });

  it('queries by date range (inclusive)', async () => {
    const h = newHistory();
    const t0 = Date.UTC(2026, 0, 1);
    for (let i = 0; i < 5; i++) await h.record(make({ startedAt: t0 + i * 86_400_000 }));
    const mid = await h.query({ from: t0 + 86_400_000, to: t0 + 3 * 86_400_000, order: 'asc' });
    expect(mid.map((r) => r.id)).toEqual(['id-2', 'id-3', 'id-4']);
    expect(await h.query({ from: t0 + 10 * 86_400_000 })).toEqual([]);
  });

  it('searches text across fields, case-insensitively, all terms required', async () => {
    const h = newHistory();
    await h.record(make({ firmwareName: 'WLED 0.15', chip: 'ESP32-S3', notes: 'Aula Física' }));
    await h.record(make({ firmwareName: 'MicroPython', chip: 'ESP32', mac: 'DE:AD:BE:EF:00:01', outcome: 'failed', error: 'Timeout writing' }));
    expect((await h.query({ text: 'wled' })).map((r) => r.id)).toEqual(['id-1']);
    expect((await h.query({ text: 'ESP32-S3 aula' })).map((r) => r.id)).toEqual(['id-1']);
    expect((await h.query({ text: 'deadbeef0001' })).map((r) => r.id)).toEqual(['id-2']);
    expect((await h.query({ text: 'de:ad:be' })).map((r) => r.id)).toEqual(['id-2']);
    expect((await h.query({ text: 'timeout' })).map((r) => r.id)).toEqual(['id-2']);
    expect((await h.query({ text: SHA.slice(0, 10) })).length).toBe(2);
    expect(await h.query({ text: 'nothing like this' })).toEqual([]);
    expect((await h.query({ outcome: 'failed' })).map((r) => r.id)).toEqual(['id-2']);
    expect((await h.query({ text: '   ' })).length).toBe(2);
  });

  it('lists boards (one per MAC, newest first)', async () => {
    const h = newHistory();
    await h.record(make({ mac: 'AA:BB:CC:DD:EE:01', startedAt: 1000 }));
    await h.record(make({ mac: 'AA:BB:CC:DD:EE:02', startedAt: 3000 }));
    await h.record(make({ mac: 'AA:BB:CC:DD:EE:01', startedAt: 2000, outcome: 'failed' }));
    await h.record(make({ mac: undefined, startedAt: 4000 }));
    const boards = await h.boards();
    expect(boards.map((b) => [b.mac, b.count, b.last.startedAt])).toEqual([
      ['aa:bb:cc:dd:ee:02', 1, 3000],
      ['aa:bb:cc:dd:ee:01', 2, 2000],
    ]);
  });

  it('updates notes', async () => {
    const h = newHistory();
    const r = await h.record(make({ notes: 'first' }));
    expect((await h.updateNotes(r.id, 'second'))!.notes).toBe('second');
    expect((await h.updateNotes(r.id, ''))!.notes).toBeUndefined();
    expect(await h.updateNotes('missing', 'x')).toBeUndefined();
  });

  it('deletes one, matching and all', async () => {
    const h = newHistory();
    for (let i = 0; i < 4; i++) await h.record(make({ mac: i < 2 ? 'AA:BB:CC:DD:EE:01' : 'AA:BB:CC:DD:EE:02' }));
    await h.remove('id-1');
    expect(await h.count()).toBe(3);
    expect(await h.removeMatching({ mac: 'AA:BB:CC:DD:EE:02' })).toBe(2);
    expect(await h.count()).toBe(1);
    await h.clear();
    expect(await h.count()).toBe(0);
  });

  it('prunes oldest first beyond the cap', async () => {
    const h = newHistory(10);
    for (let i = 0; i < 15; i++) await h.record(make({ startedAt: 1000 + i }));
    expect(await h.count()).toBe(10);
    const ids = (await h.query({ order: 'asc' })).map((r) => r.startedAt);
    expect(ids[0]).toBe(1005);
    expect(ids[9]).toBe(1014);
  });

  it('keeps the newest even when inserted out of order', async () => {
    const h = newHistory(10);
    for (let i = 0; i < 10; i++) await h.record(make({ startedAt: 5000 + i }));
    await h.record(make({ startedAt: 1 })); // very old record: it is the one that goes
    expect(await h.count()).toBe(10);
    expect((await h.query({ from: 0, to: 2 })).length).toBe(0);
  });
});

describe('export / import', () => {
  it('exports CSV with injection protection', async () => {
    const h = newHistory();
    await h.record(make({ firmwareName: '=HYPERLINK("http://evil")', notes: 'a, "b"\nc', error: '@x', testSummary: { passed: 3, failed: 1 } }));
    await h.record(make({ mac: undefined, outcome: 'failed', error: 'boom', durationMs: 1500 }));
    const rows = parseCsv(await h.exportCsv({ order: 'asc' }));
    expect(rows[0]).toEqual([...HISTORY_CSV_COLUMNS]);
    const first = rows[1]!;
    expect(first[HISTORY_CSV_COLUMNS.indexOf('firmware_name')]).toBe(`'=HYPERLINK("http://evil")`);
    expect(first[HISTORY_CSV_COLUMNS.indexOf('notes')]).toBe('a, "b"\nc');
    expect(first[HISTORY_CSV_COLUMNS.indexOf('error')]).toBe("'@x");
    expect(first[HISTORY_CSV_COLUMNS.indexOf('tests_passed')]).toBe('3');
    expect(first[HISTORY_CSV_COLUMNS.indexOf('started_at')]).toMatch(/^2026-12-10T10:00:\d\d\.000Z$/);
    expect(first[HISTORY_CSV_COLUMNS.indexOf('duration_s')]).toBe('12.3');
    expect(rows[2]![HISTORY_CSV_COLUMNS.indexOf('duration_s')]).toBe('1.5');
  });

  it('round-trips through JSON and skips existing ids', async () => {
    const a = newHistory();
    await a.record(make({ notes: 'uno' }));
    await a.record(make({ outcome: 'failed', error: 'x' }));
    const json = await a.exportJson();
    expect(JSON.parse(json).schema).toBe('flashnode.history/1');
    const b = newHistory();
    expect(await b.importJson(json)).toEqual({ added: 2, skipped: 0 });
    expect(await b.importJson(json)).toEqual({ added: 0, skipped: 2 });
    expect(await b.query({ order: 'asc' })).toEqual(await a.query({ order: 'asc' }));
  });

  it('rejects foreign or corrupt files and skips bad records', async () => {
    const h = newHistory();
    await expect(h.importJson('nope')).rejects.toThrow();
    await expect(h.importJson('{"schema":"other","records":[]}')).rejects.toThrow();
    await expect(h.importJson('{"schema":"flashnode.history/1","records":5}')).rejects.toThrow();
    const res = await h.importJson(JSON.stringify({ schema: 'flashnode.history/1', records: [{ nope: 1 }, null, { id: 'z', outcome: 'ok', startedAt: 5, durationMs: 1, source: 'file', chip: '', firmwareName: 'f', mac: '' }] }));
    expect(res).toEqual({ added: 1, skipped: 2 });
  });
});

describe('recordFromOutcome', () => {
  const target = { id: 't1', label: 'COM3', chip: 'ESP32-S3', mac: 'AA:BB:CC:DD:EE:FF' };
  const base = { target, firmwareName: 'fw', source: 'recipe' as const, startedAt: 1000, endedAt: 4000, recipeFingerprint: SHA };
  it('maps each outcome', () => {
    expect(recordFromOutcome({ ...base, outcome: { status: 'ok', durationMs: 2500 } })).toMatchObject({ outcome: 'ok', durationMs: 2500, chip: 'ESP32-S3', recipeFingerprint: SHA });
    expect(recordFromOutcome({ ...base, outcome: { status: 'failed', error: 'timeout' } })).toMatchObject({ outcome: 'failed', durationMs: 3000, error: 'timeout' });
    expect(recordFromOutcome({ ...base, outcome: { status: 'skipped', reason: 'chip_not_allowed:ESP32' } })).toMatchObject({ outcome: 'skipped', error: 'chip_not_allowed:ESP32' });
    expect(recordFromOutcome({ ...base, outcome: { status: 'cancelled' } })).toMatchObject({ outcome: 'cancelled', durationMs: 3000 });
  });
  it('is accepted by the history', async () => {
    const h = newHistory();
    const r = await h.record(recordFromOutcome({ ...base, outcome: { status: 'ok', durationMs: 10 }, testSummary: { passed: 1, failed: 0 } }));
    expect(r.mac).toBe('aa:bb:cc:dd:ee:ff');
    expect(r.testSummary).toEqual({ passed: 1, failed: 0 });
  });
});

describe('IndexedDB migrations plan', () => {
  it('lists the steps to run', () => {
    expect(pendingMigrations(0, 1)).toEqual([1]);
    expect(pendingMigrations(1, 3)).toEqual([2, 3]);
    expect(pendingMigrations(2, 2)).toEqual([]);
  });
  it('has a step for every version up to the current one', () => {
    for (let v = 1; v <= HISTORY_DB_VERSION; v++) expect(HISTORY_MIGRATIONS[v], `step ${v}`).toBeTypeOf('function');
  });
});

describe('filterRecords is pure', () => {
  it('does not mutate its input', () => {
    const recs: HistoryRecord[] = [
      { id: 'b', mac: '', chip: '', firmwareName: 'b', source: 'file', startedAt: 2, durationMs: 0, outcome: 'ok' },
      { id: 'a', mac: '', chip: '', firmwareName: 'a', source: 'file', startedAt: 1, durationMs: 0, outcome: 'ok' },
    ];
    const copy = [...recs];
    expect(filterRecords(recs, { order: 'asc' }).map((r) => r.id)).toEqual(['a', 'b']);
    expect(recs).toEqual(copy);
  });
});
