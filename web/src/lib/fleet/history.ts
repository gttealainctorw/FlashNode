/**
 * Flash history, keyed by board MAC address. Stored locally (IndexedDB) and never uploaded.
 *
 * - {@link HistoryStore} is the storage interface; {@link IndexedDbHistoryStore} is the browser adapter (versioned
 *   schema with migrations) and {@link MemoryHistoryStore} the in-memory one used by tests and as a fallback when
 *   IndexedDB is unavailable (private mode).
 * - {@link FlashHistory} adds validation, queries (by MAC, date range, text), CSV/JSON export, JSON import and
 *   oldest-first pruning on top of any store.
 */
import type { FlashTarget, TargetOutcome } from '../contracts';
import { recordsToCsv, type CsvOptions } from './csv';

// -------------------------------------------------------------------------------------------------
// Model
// -------------------------------------------------------------------------------------------------

export const HISTORY_SOURCES = ['catalog', 'file', 'repo', 'recipe'] as const;
export type HistorySource = (typeof HISTORY_SOURCES)[number];

export const HISTORY_OUTCOMES = ['ok', 'failed', 'cancelled', 'skipped'] as const;
export type HistoryOutcome = (typeof HISTORY_OUTCOMES)[number];

export interface TestSummary {
  readonly passed: number;
  readonly failed: number;
  readonly skipped?: number;
  /** One-line human summary, e.g. "I2C 0x3C, Wi-Fi 12 redes". */
  readonly text?: string;
}

export interface HistoryRecord {
  /** Unique id (UUID). */
  readonly id: string;
  /** Normalised `aa:bb:cc:dd:ee:ff`, or an empty string when the MAC is unknown. */
  readonly mac: string;
  readonly chip: string;
  readonly firmwareName: string;
  readonly firmwareSha256?: string;
  readonly source: HistorySource;
  /** Fingerprint of the recipe that drove the flash (see recipe.ts), when there was one. */
  readonly recipeFingerprint?: string;
  /** Start time, ms since the epoch. */
  readonly startedAt: number;
  readonly durationMs: number;
  readonly outcome: HistoryOutcome;
  readonly error?: string;
  readonly testSummary?: TestSummary;
  readonly notes?: string;
}

export type NewHistoryRecord = Omit<HistoryRecord, 'id' | 'mac'> & { readonly id?: string; readonly mac?: string | undefined };

export const HISTORY_LIMITS = {
  chip: 40,
  firmwareName: 200,
  error: 500,
  notes: 2000,
  testText: 300,
} as const;

export const DEFAULT_MAX_RECORDS = 5000;
const MAX_TIME = 8.64e15; // Date range limit

const HEX64 = /^[0-9a-f]{64}$/i;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** `AA-BB-CC-DD-EE-FF`, `aabbccddeeff`... -> `aa:bb:cc:dd:ee:ff`; undefined if not exactly 12 hex digits. */
export function normalizeMac(input: string | undefined | null): string | undefined {
  if (!input) return undefined;
  const hex = input.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  if (hex.length !== 12 || input.replace(/[0-9a-fA-F:\-.\s]/g, '') !== '') return undefined;
  return hex.match(/.{2}/g)!.join(':');
}

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(CONTROL, '').slice(0, max) : '');
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function normalizeTestSummary(raw: unknown): TestSummary | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const count = (v: unknown): number | undefined => (isFiniteNumber(v) && Number.isInteger(v) && v >= 0 && v <= 1_000_000 ? v : undefined);
  const passed = count(r['passed']);
  const failed = count(r['failed']);
  if (passed === undefined || failed === undefined) return undefined;
  const skipped = r['skipped'] === undefined ? undefined : count(r['skipped']);
  const text = clip(r['text'], HISTORY_LIMITS.testText);
  return { passed, failed, ...(skipped !== undefined ? { skipped } : {}), ...(text ? { text } : {}) };
}

/**
 * Validates and cleans an untrusted record (from the database or an imported file). Returns undefined when the
 * record is unusable. Over-long text is clipped and invalid optional fields are dropped.
 */
export function normalizeRecord(raw: unknown): HistoryRecord | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const id = typeof r['id'] === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(r['id']) ? r['id'] : undefined;
  if (!id) return undefined;
  const outcome = HISTORY_OUTCOMES.find((o) => o === r['outcome']);
  if (!outcome) return undefined;
  const startedAt = r['startedAt'];
  if (!isFiniteNumber(startedAt) || startedAt < 0 || startedAt > MAX_TIME) return undefined;
  const duration = r['durationMs'];
  const durationMs = isFiniteNumber(duration) && duration >= 0 ? Math.min(duration, 365 * 24 * 3600 * 1000) : 0;
  const source = HISTORY_SOURCES.find((s) => s === r['source']) ?? 'file';
  const mac = typeof r['mac'] === 'string' ? (normalizeMac(r['mac']) ?? '') : '';
  const sha = typeof r['firmwareSha256'] === 'string' && HEX64.test(r['firmwareSha256']) ? r['firmwareSha256'].toLowerCase() : undefined;
  const fp = typeof r['recipeFingerprint'] === 'string' && HEX64.test(r['recipeFingerprint']) ? r['recipeFingerprint'].toLowerCase() : undefined;
  const error = clip(r['error'], HISTORY_LIMITS.error);
  const notes = clip(r['notes'], HISTORY_LIMITS.notes);
  const test = normalizeTestSummary(r['testSummary']);
  return {
    id,
    mac,
    chip: clip(r['chip'], HISTORY_LIMITS.chip),
    firmwareName: clip(r['firmwareName'], HISTORY_LIMITS.firmwareName),
    ...(sha ? { firmwareSha256: sha } : {}),
    source,
    ...(fp ? { recipeFingerprint: fp } : {}),
    startedAt: Math.floor(startedAt),
    durationMs: Math.round(durationMs),
    outcome,
    ...(error ? { error } : {}),
    ...(test ? { testSummary: test } : {}),
    ...(notes ? { notes } : {}),
  };
}

/** Builds a history record from what the orchestrator knows after a target finished. */
export function recordFromOutcome(input: {
  readonly target: FlashTarget;
  readonly outcome: TargetOutcome;
  readonly firmwareName: string;
  readonly firmwareSha256?: string;
  readonly source: HistorySource;
  readonly recipeFingerprint?: string;
  readonly startedAt: number;
  /** Used when the outcome carries no duration (failed / cancelled). */
  readonly endedAt?: number;
  readonly testSummary?: TestSummary;
  readonly notes?: string;
}): NewHistoryRecord {
  const { target, outcome } = input;
  const durationMs = outcome.status === 'ok' ? outcome.durationMs : Math.max(0, (input.endedAt ?? input.startedAt) - input.startedAt);
  return {
    mac: target.mac,
    chip: target.chip ?? '',
    firmwareName: input.firmwareName,
    ...(input.firmwareSha256 ? { firmwareSha256: input.firmwareSha256 } : {}),
    source: input.source,
    ...(input.recipeFingerprint ? { recipeFingerprint: input.recipeFingerprint } : {}),
    startedAt: input.startedAt,
    durationMs,
    outcome: outcome.status,
    ...(outcome.status === 'failed' ? { error: outcome.error } : {}),
    ...(outcome.status === 'skipped' ? { error: outcome.reason } : {}),
    ...(input.testSummary ? { testSummary: input.testSummary } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
  };
}

// -------------------------------------------------------------------------------------------------
// Storage
// -------------------------------------------------------------------------------------------------

export interface HistoryStore {
  put(record: HistoryRecord): Promise<void>;
  putMany(records: readonly HistoryRecord[]): Promise<void>;
  get(id: string): Promise<HistoryRecord | undefined>;
  getAll(): Promise<HistoryRecord[]>;
  remove(ids: readonly string[]): Promise<void>;
  clear(): Promise<void>;
  count(): Promise<number>;
  /** Ids of the `n` oldest records (by `startedAt`), oldest first. */
  oldest(n: number): Promise<string[]>;
  close?(): void;
}

/** In-memory store: tests, and the fallback when IndexedDB is not available. */
export class MemoryHistoryStore implements HistoryStore {
  private readonly map = new Map<string, HistoryRecord>();
  async put(record: HistoryRecord): Promise<void> {
    this.map.set(record.id, record);
  }
  async putMany(records: readonly HistoryRecord[]): Promise<void> {
    for (const r of records) this.map.set(r.id, r);
  }
  async get(id: string): Promise<HistoryRecord | undefined> {
    return this.map.get(id);
  }
  async getAll(): Promise<HistoryRecord[]> {
    return [...this.map.values()];
  }
  async remove(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.map.delete(id);
  }
  async clear(): Promise<void> {
    this.map.clear();
  }
  async count(): Promise<number> {
    return this.map.size;
  }
  async oldest(n: number): Promise<string[]> {
    return [...this.map.values()]
      .sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1))
      .slice(0, Math.max(0, n))
      .map((r) => r.id);
  }
}

export const HISTORY_DB_NAME = 'flashnode-history';
/** Bump when the object stores change and add the step to {@link HISTORY_MIGRATIONS}. */
export const HISTORY_DB_VERSION = 1;
export const HISTORY_STORE = 'records';

/** One schema step per database version; step N upgrades a database from version N-1 to N. */
export const HISTORY_MIGRATIONS: Readonly<Record<number, (db: IDBDatabase, tx: IDBTransaction) => void>> = {
  1: (db) => {
    const store = db.createObjectStore(HISTORY_STORE, { keyPath: 'id' });
    store.createIndex('mac', 'mac', { unique: false });
    store.createIndex('startedAt', 'startedAt', { unique: false });
  },
};

/** Versions whose migration step must run when upgrading `oldVersion` -> `newVersion` (pure; unit-tested). */
export function pendingMigrations(oldVersion: number, newVersion: number): number[] {
  const steps: number[] = [];
  for (let v = oldVersion + 1; v <= newVersion; v++) steps.push(v);
  return steps;
}

const wrap = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });

/** IndexedDB-backed store. Open lazily on first use; one connection per instance. */
export class IndexedDbHistoryStore implements HistoryStore {
  private dbPromise: Promise<IDBDatabase> | undefined;

  constructor(
    private readonly factory: IDBFactory = indexedDB,
    private readonly name: string = HISTORY_DB_NAME,
  ) {}

  private db(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = this.factory.open(this.name, HISTORY_DB_VERSION);
      req.onupgradeneeded = (event) => {
        const tx = req.transaction;
        if (!tx) return;
        for (const v of pendingMigrations(event.oldVersion, HISTORY_DB_VERSION)) HISTORY_MIGRATIONS[v]?.(req.result, tx);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Cannot open the history database'));
      req.onblocked = () => reject(new Error('The history database is blocked by another tab'));
    });
    return this.dbPromise;
  }

  private async store(mode: IDBTransactionMode): Promise<{ store: IDBObjectStore; tx: IDBTransaction }> {
    const db = await this.db();
    const tx = db.transaction(HISTORY_STORE, mode);
    return { store: tx.objectStore(HISTORY_STORE), tx };
  }

  async put(record: HistoryRecord): Promise<void> {
    await this.putMany([record]);
  }

  async putMany(records: readonly HistoryRecord[]): Promise<void> {
    const { store, tx } = await this.store('readwrite');
    for (const r of records) store.put(r);
    await done(tx);
  }

  async get(id: string): Promise<HistoryRecord | undefined> {
    const { store } = await this.store('readonly');
    return normalizeRecord(await wrap(store.get(id)));
  }

  async getAll(): Promise<HistoryRecord[]> {
    const { store } = await this.store('readonly');
    const raw = (await wrap(store.getAll())) as unknown[];
    return raw.map(normalizeRecord).filter((r): r is HistoryRecord => r !== undefined);
  }

  async remove(ids: readonly string[]): Promise<void> {
    const { store, tx } = await this.store('readwrite');
    for (const id of ids) store.delete(id);
    await done(tx);
  }

  async clear(): Promise<void> {
    const { store, tx } = await this.store('readwrite');
    store.clear();
    await done(tx);
  }

  async count(): Promise<number> {
    const { store } = await this.store('readonly');
    return wrap(store.count());
  }

  async oldest(n: number): Promise<string[]> {
    if (n <= 0) return [];
    const { store } = await this.store('readonly');
    const keys: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const req = store.index('startedAt').openKeyCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || keys.length >= n) {
          resolve();
          return;
        }
        keys.push(String(cursor.primaryKey));
        cursor.continue();
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB cursor failed'));
    });
    return keys;
  }

  close(): void {
    void this.dbPromise?.then((db) => db.close());
    this.dbPromise = undefined;
  }
}

/** The best store available here: IndexedDB when present, otherwise memory (history then lasts for the session). */
export function createDefaultHistoryStore(): HistoryStore {
  return typeof indexedDB !== 'undefined' ? new IndexedDbHistoryStore() : new MemoryHistoryStore();
}

// -------------------------------------------------------------------------------------------------
// Queries and history facade
// -------------------------------------------------------------------------------------------------

export interface HistoryQuery {
  /** Any MAC spelling; matched after normalisation. */
  readonly mac?: string;
  /** Inclusive lower bound on `startedAt` (ms). */
  readonly from?: number;
  /** Inclusive upper bound on `startedAt` (ms). */
  readonly to?: number;
  /** Case-insensitive search over MAC, chip, firmware, hashes, notes and errors. */
  readonly text?: string;
  readonly outcome?: HistoryOutcome;
  readonly source?: HistorySource;
  /** Default `desc` (newest first). */
  readonly order?: 'asc' | 'desc';
  readonly limit?: number;
}

export interface MacSummary {
  readonly mac: string;
  readonly count: number;
  readonly last: HistoryRecord;
}

const haystack = (r: HistoryRecord): string =>
  [r.mac, r.mac.replace(/:/g, ''), r.chip, r.firmwareName, r.firmwareSha256, r.recipeFingerprint, r.notes, r.error, r.testSummary?.text, r.source, r.outcome]
    .filter((x): x is string => typeof x === 'string' && x !== '')
    .join('\n')
    .toLowerCase();

/** Pure filter + sort used by {@link FlashHistory.query}. */
export function filterRecords(records: readonly HistoryRecord[], q: HistoryQuery = {}): HistoryRecord[] {
  const mac = q.mac !== undefined ? normalizeMac(q.mac) : undefined;
  const text = q.text?.trim().toLowerCase() ?? '';
  // A MAC-looking term (any separator style) is compared in its normalised form.
  const terms = text === '' ? [] : text.split(/\s+/).map((t) => normalizeMac(t) ?? t);
  let out = records.filter((r) => {
    if (q.mac !== undefined && (mac === undefined || r.mac !== mac)) return false;
    if (q.from !== undefined && r.startedAt < q.from) return false;
    if (q.to !== undefined && r.startedAt > q.to) return false;
    if (q.outcome !== undefined && r.outcome !== q.outcome) return false;
    if (q.source !== undefined && r.source !== q.source) return false;
    if (terms.length > 0) {
      const h = haystack(r);
      if (!terms.every((t) => h.includes(t))) return false;
    }
    return true;
  });
  const dir = q.order === 'asc' ? 1 : -1;
  out = out.sort((a, b) => dir * (a.startedAt - b.startedAt) || dir * (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return q.limit !== undefined && q.limit >= 0 ? out.slice(0, q.limit) : out;
}

export const HISTORY_CSV_COLUMNS = [
  'started_at',
  'mac',
  'chip',
  'firmware_name',
  'firmware_sha256',
  'source',
  'recipe_fingerprint',
  'duration_s',
  'outcome',
  'error',
  'tests_passed',
  'tests_failed',
  'notes',
  'id',
] as const;

export const HISTORY_JSON_SCHEMA = 'flashnode.history/1';
const MAX_IMPORT_CHARS = 20_000_000;
const MAX_IMPORT_RECORDS = 100_000;

export interface FlashHistoryOptions {
  /** Oldest records are removed beyond this many. Default {@link DEFAULT_MAX_RECORDS}. */
  readonly maxRecords?: number;
  readonly newId?: () => string;
  readonly now?: () => number;
}

function defaultId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export class FlashHistory {
  readonly maxRecords: number;
  private readonly newId: () => string;
  private readonly now: () => number;

  constructor(
    private readonly store: HistoryStore,
    options: FlashHistoryOptions = {},
  ) {
    this.maxRecords = Math.min(100_000, Math.max(10, Math.floor(options.maxRecords ?? DEFAULT_MAX_RECORDS)));
    this.newId = options.newId ?? defaultId;
    this.now = options.now ?? Date.now;
  }

  /** Validates, stores and prunes. Throws if the record is unusable (programming error). */
  async record(input: NewHistoryRecord): Promise<HistoryRecord> {
    const clean = normalizeRecord({ ...input, id: input.id ?? this.newId(), mac: input.mac ?? '', startedAt: input.startedAt ?? this.now() });
    if (!clean) throw new Error('Invalid history record');
    await this.store.put(clean);
    await this.prune();
    return clean;
  }

  async get(id: string): Promise<HistoryRecord | undefined> {
    return this.store.get(id);
  }

  async count(): Promise<number> {
    return this.store.count();
  }

  async query(q: HistoryQuery = {}): Promise<HistoryRecord[]> {
    return filterRecords(await this.store.getAll(), q);
  }

  /** One entry per MAC (boards seen), most recently flashed first. Records without a MAC are skipped. */
  async boards(): Promise<MacSummary[]> {
    const byMac = new Map<string, { count: number; last: HistoryRecord }>();
    for (const r of await this.store.getAll()) {
      if (!r.mac) continue;
      const e = byMac.get(r.mac);
      if (!e) byMac.set(r.mac, { count: 1, last: r });
      else {
        e.count++;
        if (r.startedAt > e.last.startedAt) e.last = r;
      }
    }
    return [...byMac.entries()].map(([mac, v]) => ({ mac, ...v })).sort((a, b) => b.last.startedAt - a.last.startedAt);
  }

  /** Replaces the notes of a record (empty string clears them). */
  async updateNotes(id: string, notes: string): Promise<HistoryRecord | undefined> {
    const existing = await this.store.get(id);
    if (!existing) return undefined;
    const { notes: _old, ...rest } = existing;
    void _old;
    const updated = normalizeRecord({ ...rest, ...(notes.trim() ? { notes } : {}) });
    if (!updated) return undefined;
    await this.store.put(updated);
    return updated;
  }

  async remove(id: string): Promise<void> {
    await this.store.remove([id]);
  }

  /** Deletes every record matching the query (all records when the query is empty). */
  async removeMatching(q: HistoryQuery): Promise<number> {
    const ids = (await this.query(q)).map((r) => r.id);
    await this.store.remove(ids);
    return ids.length;
  }

  async clear(): Promise<void> {
    await this.store.clear();
  }

  /** Oldest-first pruning down to `maxRecords`. Returns how many records were removed. */
  async prune(): Promise<number> {
    const total = await this.store.count();
    if (total <= this.maxRecords) return 0;
    const excess = total - this.maxRecords;
    await this.store.remove(await this.store.oldest(excess));
    return excess;
  }

  async exportCsv(q: HistoryQuery = {}, options: CsvOptions = {}): Promise<string> {
    return historyToCsv(await this.query(q), options);
  }

  async exportJson(q: HistoryQuery = {}): Promise<string> {
    return historyToJson(await this.query(q), new Date(this.now()));
  }

  /** Merges records from an exported JSON document. Existing ids are kept untouched. */
  async importJson(text: string): Promise<{ added: number; skipped: number }> {
    if (typeof text !== 'string' || text.length > MAX_IMPORT_CHARS) throw new Error('History file too large');
    let doc: unknown;
    try {
      doc = JSON.parse(text);
    } catch {
      throw new Error('Not a valid history file');
    }
    const list = typeof doc === 'object' && doc !== null && (doc as Record<string, unknown>)['schema'] === HISTORY_JSON_SCHEMA ? (doc as Record<string, unknown>)['records'] : undefined;
    if (!Array.isArray(list) || list.length > MAX_IMPORT_RECORDS) throw new Error('Not a FlashNode history file');
    const existing = new Set((await this.store.getAll()).map((r) => r.id));
    const fresh: HistoryRecord[] = [];
    let skipped = 0;
    for (const raw of list) {
      const r = normalizeRecord(raw);
      if (!r || existing.has(r.id)) skipped++;
      else {
        existing.add(r.id);
        fresh.push(r);
      }
    }
    await this.store.putMany(fresh);
    await this.prune();
    return { added: fresh.length, skipped };
  }
}

export function historyToCsv(records: readonly HistoryRecord[], options: CsvOptions = {}): string {
  return recordsToCsv(
    HISTORY_CSV_COLUMNS,
    records.map((r) => ({
      started_at: new Date(r.startedAt).toISOString(),
      mac: r.mac,
      chip: r.chip,
      firmware_name: r.firmwareName,
      firmware_sha256: r.firmwareSha256 ?? '',
      source: r.source,
      recipe_fingerprint: r.recipeFingerprint ?? '',
      duration_s: (r.durationMs / 1000).toFixed(1),
      outcome: r.outcome,
      error: r.error ?? '',
      tests_passed: r.testSummary?.passed ?? '',
      tests_failed: r.testSummary?.failed ?? '',
      notes: r.notes ?? '',
      id: r.id,
    })),
    options,
  );
}

export function historyToJson(records: readonly HistoryRecord[], exportedAt: Date = new Date()): string {
  return JSON.stringify({ schema: HISTORY_JSON_SCHEMA, exportedAt: exportedAt.toISOString(), records }, null, 2) + '\n';
}
