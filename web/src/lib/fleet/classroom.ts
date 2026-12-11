/**
 * Classroom session model: the teacher loads ONE recipe, students plug in their boards, and the panel shows every
 * board's stage. The model is plain data + a few methods (no DOM): the Classroom panel renders `boards`, `stats()`
 * and the CSV, and drives the stages from the orchestrator through {@link attachFleetToClassroom}.
 *
 * A session can be exported as a JSON snapshot and imported later (e.g. to continue next class or to keep a
 * record). Stages that were in progress when the snapshot was taken come back as `waiting`.
 */
import { recordsToCsv, type CsvOptions } from './csv';
import type { TestSummary } from './history';
import type { FleetEvent, FleetRunner } from './orchestrator';
import { validateRecipe, type Recipe } from './recipe';

export const CLASSROOM_STAGES = ['waiting', 'flashing', 'wifi', 'testing', 'done', 'failed'] as const;
export type ClassroomStage = (typeof CLASSROOM_STAGES)[number];

/** Stages in which a board is being worked on. */
const ACTIVE: readonly ClassroomStage[] = ['flashing', 'wifi', 'testing'];
const isFinal = (s: ClassroomStage): boolean => s === 'done' || s === 'failed';

export interface ClassroomBoard {
  /** Same id as the FlashTarget handed to the orchestrator. */
  readonly id: string;
  /** What the teacher sees: "Mesa 3", a student's name, the port... */
  readonly label: string;
  readonly chip?: string;
  /** Normalised lowercase `aa:bb:..`, when known. */
  readonly mac?: string;
  readonly stage: ClassroomStage;
  /** When the board entered its current stage (ms). */
  readonly stageSince: number;
  readonly connectedAt: number;
  /** First time flashing began (ms). */
  readonly startedAt?: number;
  /** When it reached `done` or `failed` (ms). */
  readonly finishedAt?: number;
  /** How many times flashing was started. */
  readonly attempts: number;
  readonly error?: string;
  readonly testSummary?: TestSummary;
  readonly notes?: string;
}

export const MAX_CLASSROOM_BOARDS = 500;
const MAX_LABEL = 80;
const MAX_NOTE = 1000;
const MAX_ERROR = 500;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F]/g;

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(CONTROL, ' ').trim().slice(0, max) : '');
const cleanMac = (v: unknown): string | undefined => {
  if (typeof v !== 'string' || !/^[0-9a-fA-F:.\-\s]+$/.test(v)) return undefined;
  const hex = v.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  return hex.length === 12 ? hex.match(/.{2}/g)!.join(':') : undefined;
};

export interface ClassroomStats {
  readonly total: number;
  readonly byStage: Readonly<Record<ClassroomStage, number>>;
  /** done + failed. */
  readonly finished: number;
  /** done / total, 0..1 (0 for an empty room). */
  readonly doneRatio: number;
  /** finished / total, 0..1. */
  readonly progress: number;
  readonly avgDurationMs: number | undefined;
  readonly medianDurationMs: number | undefined;
  readonly slowest: { readonly id: string; readonly durationMs: number } | undefined;
  /** Boards currently being worked on (flashing, wifi, testing). */
  readonly active: number;
  /** True when there is at least one board and every board is done or failed. */
  readonly complete: boolean;
}

export interface ClassroomReportRow {
  readonly board: string;
  readonly mac: string;
  readonly chip: string;
  readonly firmware: string;
  readonly recipe_fingerprint: string;
  readonly result: ClassroomStage;
  readonly started_at: string;
  readonly finished_at: string;
  readonly duration_s: string;
  readonly attempts: number;
  readonly tests_passed: number | '';
  readonly tests_failed: number | '';
  readonly error: string;
  readonly notes: string;
}

export const CLASSROOM_CSV_COLUMNS = [
  'board',
  'mac',
  'chip',
  'firmware',
  'recipe_fingerprint',
  'result',
  'started_at',
  'finished_at',
  'duration_s',
  'attempts',
  'tests_passed',
  'tests_failed',
  'error',
  'notes',
] as const satisfies readonly (keyof ClassroomReportRow)[];

export const CLASSROOM_SCHEMA = 'flashnode.classroom/1';

export interface ClassroomSnapshot {
  readonly schema: typeof CLASSROOM_SCHEMA;
  readonly name: string;
  readonly createdAt: number;
  readonly exportedAt: number;
  readonly recipe?: Recipe;
  readonly recipeFingerprint?: string;
  readonly boards: readonly ClassroomBoard[];
}

export interface ClassroomOptions {
  readonly name?: string | undefined;
  readonly recipe?: Recipe;
  readonly recipeFingerprint?: string;
  readonly now?: () => number;
}

export type ClassroomListener = () => void;

export type RestoreFailure = 'json' | 'schema' | 'too_many_boards' | 'recipe';

export class ClassroomSession {
  name: string;
  private _recipe: Recipe | undefined;
  private _fingerprint: string | undefined;
  readonly createdAt: number;
  private readonly now: () => number;
  private readonly map = new Map<string, ClassroomBoard>();
  private readonly listeners = new Set<ClassroomListener>();

  constructor(options: ClassroomOptions = {}) {
    this.now = options.now ?? Date.now;
    this.name = clip(options.name, MAX_LABEL) || 'Aula';
    this._recipe = options.recipe;
    this._fingerprint = options.recipeFingerprint;
    this.createdAt = this.now();
  }

  // ---- observation ----------------------------------------------------------------------------

  /** Notified after every change (coarse; the UI re-reads `boards`/`stats()`). Returns the unsubscribe function. */
  subscribe(listener: ClassroomListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const l of [...this.listeners]) {
      try {
        l();
      } catch {
        /* ignore UI errors */
      }
    }
  }

  get recipe(): Recipe | undefined {
    return this._recipe;
  }

  get recipeFingerprint(): string | undefined {
    return this._fingerprint;
  }

  setRecipe(recipe: Recipe | undefined, fingerprint?: string): void {
    this._recipe = recipe;
    this._fingerprint = fingerprint;
    this.changed();
  }

  /** Boards in connection order. */
  get boards(): readonly ClassroomBoard[] {
    return [...this.map.values()];
  }

  get(id: string): ClassroomBoard | undefined {
    return this.map.get(id);
  }

  // ---- mutation -------------------------------------------------------------------------------

  /**
   * Adds a connected board. If a board with the same MAC is already in the room (the student unplugged and plugged
   * it again) the existing entry is kept, re-keyed to the new id, so a finished board stays finished.
   * Returns undefined when the room is full.
   */
  addBoard(target: { id: string; label: string; chip?: string | undefined; mac?: string | undefined }): ClassroomBoard | undefined {
    const mac = cleanMac(target.mac);
    const chip = target.chip ? clip(target.chip, 40) : undefined;
    const label = clip(target.label, MAX_LABEL) || target.id;
    const sameId = this.map.get(target.id);
    const sameMac = mac ? [...this.map.values()].find((b) => b.mac === mac) : undefined;
    const existing = sameId ?? sameMac;
    if (existing) {
      if (existing.id !== target.id) this.map.delete(existing.id);
      const merged: ClassroomBoard = {
        ...existing,
        id: target.id,
        label: sameId ? label : existing.label,
        ...(chip ? { chip } : {}),
        ...(mac ? { mac } : {}),
      };
      this.map.set(target.id, merged);
      this.changed();
      return merged;
    }
    if (this.map.size >= MAX_CLASSROOM_BOARDS) return undefined;
    const t = this.now();
    const board: ClassroomBoard = {
      id: target.id,
      label,
      ...(chip ? { chip } : {}),
      ...(mac ? { mac } : {}),
      stage: 'waiting',
      stageSince: t,
      connectedAt: t,
      attempts: 0,
    };
    this.map.set(board.id, board);
    this.changed();
    return board;
  }

  removeBoard(id: string): boolean {
    const ok = this.map.delete(id);
    if (ok) this.changed();
    return ok;
  }

  setLabel(id: string, label: string): void {
    this.patch(id, (b) => ({ ...b, label: clip(label, MAX_LABEL) || b.label }));
  }

  setNotes(id: string, notes: string): void {
    this.patch(id, (b) => {
      const { notes: _old, ...rest } = b;
      void _old;
      const clean = clip(notes, MAX_NOTE);
      return clean ? { ...rest, notes: clean } : rest;
    });
  }

  /** Updates what is known about the board once it has been detected. */
  setInfo(id: string, info: { chip?: string | undefined; mac?: string | undefined }): void {
    this.patch(id, (b) => {
      const mac = cleanMac(info.mac);
      return { ...b, ...(info.chip ? { chip: clip(info.chip, 40) } : {}), ...(mac ? { mac } : {}) };
    });
  }

  /**
   * Moves a board to another stage. Finished boards (`done`/`failed`) only leave their stage through {@link reset}.
   * Returns false when the board does not exist or the move is not allowed.
   */
  setStage(id: string, stage: ClassroomStage): boolean {
    const b = this.map.get(id);
    if (!b || isFinal(b.stage)) return false;
    if (b.stage === stage) return true;
    const t = this.now();
    const entering = stage === 'flashing' && b.stage === 'waiting';
    this.map.set(id, {
      ...b,
      stage,
      stageSince: t,
      ...(entering ? { attempts: b.attempts + 1, ...(b.startedAt === undefined ? { startedAt: t } : {}) } : {}),
      ...(isFinal(stage) ? { finishedAt: t } : {}),
    });
    this.changed();
    return true;
  }

  /** Marks a board as done (optionally with its test result). */
  complete(id: string, extra: { testSummary?: TestSummary } = {}): boolean {
    const b = this.map.get(id);
    if (!b) return false;
    const t = this.now();
    const { error: _e, ...rest } = b;
    void _e;
    this.map.set(id, {
      ...rest,
      stage: 'done',
      stageSince: t,
      finishedAt: t,
      startedAt: b.startedAt ?? t,
      attempts: Math.max(1, b.attempts),
      ...(extra.testSummary ? { testSummary: extra.testSummary } : {}),
    });
    this.changed();
    return true;
  }

  fail(id: string, error: string): boolean {
    const b = this.map.get(id);
    if (!b) return false;
    const t = this.now();
    this.map.set(id, {
      ...b,
      stage: 'failed',
      stageSince: t,
      finishedAt: t,
      startedAt: b.startedAt ?? t,
      attempts: Math.max(1, b.attempts),
      error: clip(error, MAX_ERROR) || 'error',
    });
    this.changed();
    return true;
  }

  /** Back to `waiting` for another attempt (keeps label, MAC, notes and the attempt counter). */
  reset(id: string): boolean {
    const b = this.map.get(id);
    if (!b) return false;
    const { error: _e, finishedAt: _f, startedAt: _s, testSummary: _t, ...rest } = b;
    void _e;
    void _f;
    void _s;
    void _t;
    this.map.set(id, { ...rest, stage: 'waiting', stageSince: this.now() });
    this.changed();
    return true;
  }

  /** Puts every failed board back to `waiting`. Returns how many were reset. */
  resetFailed(): number {
    let n = 0;
    for (const b of this.boards) if (b.stage === 'failed' && this.reset(b.id)) n++;
    return n;
  }

  private patch(id: string, fn: (b: ClassroomBoard) => ClassroomBoard): void {
    const b = this.map.get(id);
    if (!b) return;
    this.map.set(id, fn(b));
    this.changed();
  }

  // ---- derived data ---------------------------------------------------------------------------

  /** Duration of a board's flashing, ms; for boards still working, the time so far. */
  durationOf(b: ClassroomBoard): number | undefined {
    if (b.startedAt === undefined) return undefined;
    return Math.max(0, (b.finishedAt ?? this.now()) - b.startedAt);
  }

  stats(): ClassroomStats {
    const byStage = Object.fromEntries(CLASSROOM_STAGES.map((s) => [s, 0])) as Record<ClassroomStage, number>;
    const durations: number[] = [];
    let slowest: ClassroomStats['slowest'];
    for (const b of this.map.values()) {
      byStage[b.stage]++;
      if (b.stage === 'done' && b.startedAt !== undefined && b.finishedAt !== undefined) {
        const d = Math.max(0, b.finishedAt - b.startedAt);
        durations.push(d);
        if (!slowest || d > slowest.durationMs) slowest = { id: b.id, durationMs: d };
      }
    }
    durations.sort((a, b) => a - b);
    const total = this.map.size;
    const finished = byStage.done + byStage.failed;
    const mid = durations.length >> 1;
    return {
      total,
      byStage,
      finished,
      doneRatio: total === 0 ? 0 : byStage.done / total,
      progress: total === 0 ? 0 : finished / total,
      avgDurationMs: durations.length === 0 ? undefined : Math.round(durations.reduce((a, b) => a + b, 0) / durations.length),
      medianDurationMs:
        durations.length === 0 ? undefined : durations.length % 2 ? durations[mid]! : Math.round((durations[mid - 1]! + durations[mid]!) / 2),
      slowest,
      active: byStage.flashing + byStage.wifi + byStage.testing,
      complete: total > 0 && finished === total,
    };
  }

  /** Boards that have been in an active stage longer than `thresholdMs` (a student probably needs help). */
  stuckBoards(thresholdMs: number): ClassroomBoard[] {
    const t = this.now();
    return this.boards.filter((b) => ACTIVE.includes(b.stage) && t - b.stageSince > thresholdMs);
  }

  /** Report rows, in connection order. */
  rows(): ClassroomReportRow[] {
    const fp = this._fingerprint ?? '';
    const fw = this._recipe?.name ?? '';
    const iso = (ms: number | undefined): string => (ms === undefined || !Number.isFinite(ms) ? '' : new Date(ms).toISOString());
    return this.boards.map((b) => {
      const d = b.finishedAt !== undefined && b.startedAt !== undefined ? Math.max(0, b.finishedAt - b.startedAt) : undefined;
      return {
        board: b.label,
        mac: b.mac ?? '',
        chip: b.chip ?? '',
        firmware: fw,
        recipe_fingerprint: fp,
        result: b.stage,
        started_at: iso(b.startedAt),
        finished_at: iso(b.finishedAt),
        duration_s: d === undefined ? '' : (d / 1000).toFixed(1),
        attempts: b.attempts,
        tests_passed: b.testSummary?.passed ?? '',
        tests_failed: b.testSummary?.failed ?? '',
        error: b.error ?? '',
        notes: b.notes ?? '',
      };
    });
  }

  /** Final report as CSV (same formula-injection protection as the desktop report). */
  toCsv(options: CsvOptions = {}): string {
    return classroomRowsToCsv(this.rows(), options);
  }

  // ---- export / import ------------------------------------------------------------------------

  snapshot(): ClassroomSnapshot {
    return {
      schema: CLASSROOM_SCHEMA,
      name: this.name,
      createdAt: this.createdAt,
      exportedAt: this.now(),
      ...(this._recipe ? { recipe: this._recipe } : {}),
      ...(this._fingerprint ? { recipeFingerprint: this._fingerprint } : {}),
      boards: this.boards,
    };
  }

  toJson(): string {
    return JSON.stringify(this.snapshot(), null, 2) + '\n';
  }

  /** Restores a session from a snapshot object or JSON text. Never throws; bad input gives `ok: false`. */
  static restore(input: unknown, options: { now?: () => number } = {}): { ok: true; session: ClassroomSession } | { ok: false; reason: RestoreFailure } {
    let doc: unknown = input;
    if (typeof input === 'string') {
      if (input.length > 5_000_000) return { ok: false, reason: 'json' };
      try {
        doc = JSON.parse(input);
      } catch {
        return { ok: false, reason: 'json' };
      }
    }
    if (typeof doc !== 'object' || doc === null || (doc as Record<string, unknown>)['schema'] !== CLASSROOM_SCHEMA) return { ok: false, reason: 'schema' };
    const d = doc as Record<string, unknown>;
    const boards = d['boards'];
    if (!Array.isArray(boards)) return { ok: false, reason: 'schema' };
    if (boards.length > MAX_CLASSROOM_BOARDS) return { ok: false, reason: 'too_many_boards' };

    let recipe: Recipe | undefined;
    if (d['recipe'] !== undefined) {
      const parsed = validateRecipe(d['recipe'], { catalogIds: null });
      if (!parsed.ok) return { ok: false, reason: 'recipe' };
      recipe = parsed.recipe;
    }
    const fp = typeof d['recipeFingerprint'] === 'string' && /^[0-9a-f]{64}$/i.test(d['recipeFingerprint']) ? d['recipeFingerprint'].toLowerCase() : undefined;
    const session = new ClassroomSession({
      name: typeof d['name'] === 'string' ? d['name'] : undefined,
      ...(recipe ? { recipe } : {}),
      ...(fp ? { recipeFingerprint: fp } : {}),
      ...(options.now ? { now: options.now } : {}),
    });
    const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 8.64e15 ? v : undefined);
    const restoredAt = session.now();
    for (const raw of boards) {
      if (typeof raw !== 'object' || raw === null) continue;
      const r = raw as Record<string, unknown>;
      const id = typeof r['id'] === 'string' && /^[A-Za-z0-9._:-]{1,80}$/.test(r['id']) ? r['id'] : undefined;
      const savedStage = CLASSROOM_STAGES.find((s) => s === r['stage']);
      if (!id || !savedStage || session.map.has(id)) continue;
      const interrupted = ACTIVE.includes(savedStage);
      const stage: ClassroomStage = interrupted ? 'waiting' : savedStage;
      const chip = clip(r['chip'], 40);
      const mac = cleanMac(r['mac']);
      const startedAt = interrupted ? undefined : num(r['startedAt']);
      const finishedAt = isFinal(stage) ? num(r['finishedAt']) : undefined;
      const error = clip(r['error'], MAX_ERROR);
      const notes = clip(r['notes'], MAX_NOTE);
      const ts = r['testSummary'] as Partial<TestSummary> | null | undefined;
      const test =
        typeof ts === 'object' && ts !== null && typeof ts.passed === 'number' && typeof ts.failed === 'number' && Number.isFinite(ts.passed) && Number.isFinite(ts.failed)
          ? { passed: Math.max(0, Math.floor(ts.passed)), failed: Math.max(0, Math.floor(ts.failed)) }
          : undefined;
      session.map.set(id, {
        id,
        label: clip(r['label'], MAX_LABEL) || id,
        ...(chip ? { chip } : {}),
        ...(mac ? { mac } : {}),
        stage,
        stageSince: interrupted ? restoredAt : (num(r['stageSince']) ?? restoredAt),
        connectedAt: num(r['connectedAt']) ?? restoredAt,
        ...(startedAt !== undefined ? { startedAt } : {}),
        ...(finishedAt !== undefined ? { finishedAt } : {}),
        attempts: Math.min(1000, Math.max(0, Math.floor(num(r['attempts']) ?? 0))),
        ...(stage === 'failed' && error ? { error } : {}),
        ...(test ? { testSummary: test } : {}),
        ...(notes ? { notes } : {}),
      });
    }
    return { ok: true, session };
  }
}

export function classroomRowsToCsv(rows: readonly ClassroomReportRow[], options: CsvOptions = {}): string {
  return recordsToCsv(CLASSROOM_CSV_COLUMNS, rows, options);
}

// -------------------------------------------------------------------------------------------------
// Orchestrator bridge
// -------------------------------------------------------------------------------------------------

/** Maps a phase id reported by `runOne` to a classroom stage. Unknown phases count as `flashing`. */
export function stageForPhase(phase: string | undefined): ClassroomStage {
  if (phase === 'wifi') return 'wifi';
  if (phase === 'test' || phase === 'testing') return 'testing';
  return 'flashing';
}

/**
 * Keeps a classroom in sync with a FleetRunner: started -> flashing, phase changes -> wifi/testing, ok -> done,
 * failed/skipped -> failed (with the reason), cancelled -> back to waiting. Returns the unsubscribe function.
 */
export function attachFleetToClassroom(runner: FleetRunner, session: ClassroomSession): () => void {
  return runner.subscribe((event: FleetEvent) => {
    if (event.type === 'queued' || event.type === 'run-started' || event.type === 'run-finished') return;
    const id = event.status.target.id;
    const board = session.get(id);
    if (!board) return;
    if (event.type === 'started') {
      if (isFinal(board.stage)) session.reset(id);
      session.setStage(id, 'flashing');
    } else if (event.type === 'progress') {
      session.setStage(id, stageForPhase(event.status.phase));
    } else {
      const outcome = event.status.outcome;
      if (!outcome) return;
      if (outcome.status === 'ok') session.complete(id);
      else if (outcome.status === 'failed') session.fail(id, outcome.error);
      else if (outcome.status === 'skipped') session.fail(id, outcome.reason);
      else if (!isFinal(board.stage)) session.reset(id);
    }
  });
}
