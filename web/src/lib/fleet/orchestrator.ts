/**
 * Multi-board runner. The shell supplies the FlashTargets (one per connected board) and a `runOne` function
 * that does the real work for a single board (flash, Wi-Fi, test...); this module only schedules it:
 *
 * - bounded concurrency (1..8), configurable while running,
 * - one child AbortSignal per running target, plus a global cancel,
 * - boards whose chip the recipe does not allow are skipped (not started),
 * - "retry failed only",
 * - per-target progress/events for the UI and an aggregate summary.
 *
 * Pure scheduling logic: no DOM, no serial. Time comes from an injectable clock.
 */
import type { FlashTarget, TargetOutcome } from '../contracts';

export const MIN_CONCURRENCY = 1;
export const MAX_CONCURRENCY = 8;

/** Clamps to an integer in 1..8 (NaN -> 1). */
export function clampConcurrency(n: number): number {
  if (!Number.isFinite(n)) return MIN_CONCURRENCY;
  return Math.min(MAX_CONCURRENCY, Math.max(MIN_CONCURRENCY, Math.floor(n)));
}

/** What a running target can report to the UI. */
export interface TargetProgress {
  /** 0..1 within the current phase or overall (the UI decides). Values are clamped. */
  readonly fraction?: number;
  /** Free-form phase id such as `erase`, `write`, `wifi`, `test`; mapped to a classroom stage by classroom.ts. */
  readonly phase?: string;
  /** Short human message (already translated by the caller). */
  readonly message?: string;
}

export type ReportFn = (progress: TargetProgress) => void;

/** Does the real work for one board. Must resolve (not reject) with an outcome; a rejection counts as failed. */
export type RunOne = (target: FlashTarget, signal: AbortSignal, report: ReportFn) => Promise<TargetOutcome>;

export type TargetState = 'queued' | 'running' | 'ok' | 'failed' | 'skipped' | 'cancelled';

export interface TargetStatus {
  readonly target: FlashTarget;
  readonly state: TargetState;
  /** Latest reported fraction (1 when ok). */
  readonly fraction: number;
  readonly phase?: string;
  readonly message?: string;
  readonly outcome?: TargetOutcome;
  /** Number of times `runOne` was started for this target. */
  readonly attempts: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
}

export interface FleetSummary {
  readonly total: number;
  readonly ok: number;
  readonly failed: number;
  readonly skipped: number;
  readonly cancelled: number;
  readonly queued: number;
  readonly running: number;
  /** Wall-clock time of the run (start to now, or to the end once finished), in ms. */
  readonly totalMs: number;
  /** Sum of the durations of successful targets, in ms. */
  readonly busyMs: number;
  /** Mean progress over all targets, 0..1 (finished targets count as 1). */
  readonly progress: number;
  /** True when nothing is queued or running. */
  readonly finished: boolean;
}

export type FleetEvent =
  | { readonly type: 'run-started'; readonly total: number }
  | { readonly type: 'queued'; readonly status: TargetStatus }
  | { readonly type: 'started'; readonly status: TargetStatus }
  | { readonly type: 'progress'; readonly status: TargetStatus }
  | { readonly type: 'finished'; readonly status: TargetStatus }
  | { readonly type: 'run-finished'; readonly summary: FleetSummary };

export interface FleetOptions {
  /** 1..8. Default 2. */
  readonly concurrency?: number;
  /** Only these chips are flashed; others are skipped. Undefined/empty = any chip. Unknown chips are skipped too. */
  readonly allowedChips?: readonly string[];
  /** Clock in ms. Default `Date.now` (so fake timers control it). */
  readonly now?: () => number;
}

/** Skip reasons are machine-readable: `chip_not_allowed:<chip>` or `chip_unknown`. */
export function parseSkipReason(reason: string): { code: string; arg?: string } {
  const i = reason.indexOf(':');
  return i < 0 ? { code: reason } : { code: reason.slice(0, i), arg: reason.slice(i + 1) };
}

/** Pure aggregate used by {@link FleetRunner.summary}. */
export function summarizeStatuses(statuses: readonly TargetStatus[], totalMs: number): FleetSummary {
  const count = (s: TargetState): number => statuses.filter((x) => x.state === s).length;
  let busyMs = 0;
  let progress = 0;
  for (const s of statuses) {
    if (s.outcome?.status === 'ok') busyMs += s.outcome.durationMs;
    progress += s.state === 'queued' || s.state === 'running' ? s.fraction : 1; // finished targets count as done
  }
  const queued = count('queued');
  const running = count('running');
  return {
    total: statuses.length,
    ok: count('ok'),
    failed: count('failed'),
    skipped: count('skipped'),
    cancelled: count('cancelled'),
    queued,
    running,
    totalMs,
    busyMs,
    progress: statuses.length === 0 ? 0 : Math.min(1, progress / statuses.length),
    finished: queued === 0 && running === 0,
  };
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

interface Entry {
  status: TargetStatus;
  controller?: AbortController;
}

export class FleetRunner {
  private readonly now: () => number;
  private allowed: readonly string[] | undefined;
  private limit: number;
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<(event: FleetEvent) => void>();
  private runPromise: Promise<FleetSummary> | undefined;
  private runStart: number | undefined;
  private runEnd: number | undefined;
  private parent: AbortSignal | undefined;
  private parentListener: (() => void) | undefined;
  private cancelled = false;
  private resolveRun: ((s: FleetSummary) => void) | undefined;

  constructor(
    private readonly runOne: RunOne,
    options: FleetOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.limit = clampConcurrency(options.concurrency ?? 2);
    this.allowed = options.allowedChips && options.allowedChips.length > 0 ? [...options.allowedChips] : undefined;
  }

  // ---- configuration --------------------------------------------------------------------------

  get concurrency(): number {
    return this.limit;
  }

  /** Takes effect immediately for targets that have not started yet. */
  setConcurrency(n: number): void {
    this.limit = clampConcurrency(n);
    this.pump();
  }

  setAllowedChips(chips: readonly string[] | undefined): void {
    this.allowed = chips && chips.length > 0 ? [...chips] : undefined;
  }

  // ---- observation ----------------------------------------------------------------------------

  /** Subscribes to events; returns the unsubscribe function. A throwing listener never breaks the run. */
  subscribe(listener: (event: FleetEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: FleetEvent): void {
    for (const l of [...this.listeners]) {
      try {
        l(event);
      } catch {
        /* a UI bug must not stop flashing */
      }
    }
  }

  get statuses(): readonly TargetStatus[] {
    return [...this.entries.values()].map((e) => e.status);
  }

  statusOf(id: string): TargetStatus | undefined {
    return this.entries.get(id)?.status;
  }

  get summary(): FleetSummary {
    const end = this.runEnd ?? this.now();
    return summarizeStatuses(this.statuses, this.runStart === undefined ? 0 : Math.max(0, end - this.runStart));
  }

  get running(): boolean {
    return this.runPromise !== undefined;
  }

  // ---- control --------------------------------------------------------------------------------

  /**
   * Starts a new run over `targets` (replacing any previous results). Resolves with the summary when every
   * target is finished. Throws synchronously on programming errors (duplicate ids, run already in progress).
   */
  run(targets: readonly FlashTarget[], signal?: AbortSignal): Promise<FleetSummary> {
    if (this.runPromise) throw new Error('A run is already in progress');
    const ids = new Set<string>();
    for (const t of targets) {
      if (ids.has(t.id)) throw new Error(`Duplicate target id: ${t.id}`);
      ids.add(t.id);
    }
    this.entries.clear();
    for (const t of targets) this.entries.set(t.id, { status: { target: t, state: 'queued', fraction: 0, attempts: 0 } });
    return this.begin(signal);
  }

  /**
   * Runs again only the targets that failed (and, with `includeCancelled`, the cancelled ones). Others keep
   * their results. Resolves with the summary of the whole set.
   */
  retryFailed(signal?: AbortSignal, options: { includeCancelled?: boolean } = {}): Promise<FleetSummary> {
    if (this.runPromise) throw new Error('A run is already in progress');
    let any = false;
    for (const e of this.entries.values()) {
      const s = e.status.state;
      if (s === 'failed' || (options.includeCancelled === true && s === 'cancelled')) {
        e.status = { target: e.status.target, state: 'queued', fraction: 0, attempts: e.status.attempts };
        any = true;
      }
    }
    if (!any) return Promise.resolve(this.summary);
    return this.begin(signal);
  }

  /** Cancels everything: running targets get their signal aborted, queued ones become `cancelled`. */
  cancel(): void {
    if (!this.runPromise) return;
    this.cancelled = true;
    for (const e of this.entries.values()) {
      if (e.status.state === 'queued') this.finishWithoutRun(e, { status: 'cancelled' });
      else if (e.status.state === 'running') e.controller?.abort();
    }
    this.pump();
  }

  /** Cancels one target (queued: removed from the queue; running: its signal is aborted). */
  cancelTarget(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    if (e.status.state === 'queued') {
      this.finishWithoutRun(e, { status: 'cancelled' });
      this.pump();
    } else if (e.status.state === 'running') e.controller?.abort();
  }

  // ---- internals ------------------------------------------------------------------------------

  private begin(signal: AbortSignal | undefined): Promise<FleetSummary> {
    this.cancelled = false;
    this.runStart = this.now();
    this.runEnd = undefined;
    this.parent = signal;
    this.runPromise = new Promise<FleetSummary>((resolve) => {
      this.resolveRun = resolve;
    });
    const result = this.runPromise;
    this.emit({ type: 'run-started', total: this.entries.size });
    for (const e of this.entries.values()) if (e.status.state === 'queued') this.emit({ type: 'queued', status: e.status });

    if (signal) {
      this.parentListener = () => this.cancel();
      if (signal.aborted) this.cancelled = true;
      else signal.addEventListener('abort', this.parentListener, { once: true });
    }
    if (signal?.aborted) {
      for (const e of this.entries.values()) if (e.status.state === 'queued') this.finishWithoutRun(e, { status: 'cancelled' });
    }
    this.pump();
    return result;
  }

  private skipReason(target: FlashTarget): string | undefined {
    if (!this.allowed) return undefined;
    if (target.chip === undefined) return 'chip_unknown';
    return this.allowed.includes(target.chip) ? undefined : `chip_not_allowed:${target.chip}`;
  }

  private finishWithoutRun(e: Entry, outcome: TargetOutcome): void {
    const t = this.now();
    e.status = {
      target: e.status.target,
      state: outcome.status === 'skipped' ? 'skipped' : 'cancelled',
      fraction: e.status.fraction,
      outcome,
      attempts: e.status.attempts,
      finishedAt: t,
    };
    this.emit({ type: 'finished', status: e.status });
  }

  private runningCount(): number {
    let n = 0;
    for (const e of this.entries.values()) if (e.status.state === 'running') n++;
    return n;
  }

  private pump(): void {
    if (!this.runPromise) return;
    if (!this.cancelled) {
      // Disallowed chips are skipped right away, whatever the concurrency, so the UI shows them immediately.
      for (const e of this.entries.values()) {
        if (e.status.state !== 'queued') continue;
        const skip = this.skipReason(e.status.target);
        if (skip) this.finishWithoutRun(e, { status: 'skipped', reason: skip });
      }
      for (const e of this.entries.values()) {
        if (this.runningCount() >= this.limit) break;
        if (e.status.state === 'queued') this.start(e);
      }
    }
    const open = [...this.entries.values()].some((e) => e.status.state === 'queued' || e.status.state === 'running');
    if (!open) this.finishRun();
  }

  private start(e: Entry): void {
    const controller = new AbortController();
    e.controller = controller;
    e.status = {
      target: e.status.target,
      state: 'running',
      fraction: 0,
      attempts: e.status.attempts + 1,
      startedAt: this.now(),
    };
    this.emit({ type: 'started', status: e.status });
    const target = e.status.target;
    const report: ReportFn = (p) => {
      if (e.status.state !== 'running') return; // late reports after the outcome are ignored
      const fraction = p.fraction === undefined || !Number.isFinite(p.fraction) ? e.status.fraction : Math.min(1, Math.max(0, p.fraction));
      e.status = {
        ...e.status,
        fraction,
        ...(p.phase !== undefined ? { phase: p.phase } : {}),
        ...(p.message !== undefined ? { message: p.message } : {}),
      };
      this.emit({ type: 'progress', status: e.status });
    };

    let promise: Promise<TargetOutcome>;
    try {
      promise = this.runOne(target, controller.signal, report);
    } catch (err) {
      promise = Promise.reject(err);
    }
    void promise.then(
      (outcome) => this.settle(e, outcome),
      (err: unknown) => this.settle(e, controller.signal.aborted ? { status: 'cancelled' } : { status: 'failed', error: message(err) }),
    );
  }

  private settle(e: Entry, outcome: TargetOutcome): void {
    const finishedAt = this.now();
    const state: TargetState = outcome.status;
    e.controller = undefined;
    e.status = {
      target: e.status.target,
      state,
      fraction: outcome.status === 'ok' ? 1 : e.status.fraction,
      ...(e.status.phase !== undefined ? { phase: e.status.phase } : {}),
      outcome,
      attempts: e.status.attempts,
      ...(e.status.startedAt !== undefined ? { startedAt: e.status.startedAt } : {}),
      finishedAt,
    };
    this.emit({ type: 'finished', status: e.status });
    this.pump();
  }

  private finishRun(): void {
    if (this.parent && this.parentListener) this.parent.removeEventListener('abort', this.parentListener);
    this.parent = undefined;
    this.parentListener = undefined;
    this.runEnd = this.now();
    const summary = this.summary;
    const resolve = this.resolveRun;
    this.runPromise = undefined;
    this.resolveRun = undefined;
    this.emit({ type: 'run-finished', summary });
    resolve?.(summary);
  }
}
