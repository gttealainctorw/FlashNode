/**
 * One connected board. A `Session` owns a driver (real Web Serial or simulated), an exclusive lock, a log and an
 * event stream. Everything that touches the port goes through `withLoader` (esptool-js) or `withRaw` (plain
 * serial, REPL / monitor), so those never overlap; `busy` says who has the board right now.
 */
import { DEFAULT_BAUD } from '../baud';
import { CancelledError, errorMessage } from '../errors';
import { Log, type Logger } from '../log';
import type { PlanPart } from '../image';
import { SessionLock, type Lease } from './lock';
import { ProgressTracker } from './progress';
import type {
  BusyInfo,
  DriverContext,
  FlashProgress,
  FlashResult,
  FlashRunOptions,
  FlashStep,
  LoaderApi,
  RawChannel,
  SessionDriver,
  SessionEvent,
  SessionInfo,
  SessionListener,
  SessionPhase,
  SessionStatus,
} from './types';

export class SessionError extends Error {
  override name = 'SessionError';
  constructor(
    readonly code: 'backup_size_unknown' | 'closed' | 'not_ready',
    message: string,
  ) {
    super(message);
  }
}

export interface TaskOptions {
  /** Name shown to the user while the task holds the board (`flash`, `monitor`, `repl`...). */
  readonly owner?: string;
  /** Default true: wait for the current holder. When false, rejects with `BusyError` instead. */
  readonly wait?: boolean;
  /** Default true: ask a preemptible holder (the monitor) to stop first. */
  readonly preempt?: boolean;
  /** Lets later `preempt` requests stop this task (the monitor and the REPL set it). */
  readonly preemptible?: boolean;
  /** Serial speed for this task (loader: connection speed, raw: port speed). */
  readonly baud?: number;
  readonly signal?: AbortSignal;
}

export interface TaskContext {
  /** Aborted by `session.cancel()`, by a preempting request or when the board is lost. */
  readonly signal: AbortSignal;
  readonly log: Logger;
}

export interface SessionInit {
  readonly id: string;
  readonly driver: SessionDriver;
  readonly now?: () => number;
}

export class Session {
  readonly id: string;
  readonly driver: SessionDriver;
  readonly log = new Log();
  readonly lock = new SessionLock();

  private _status: SessionStatus = 'connecting';
  private _phase: SessionPhase = 'idle';
  private _info: SessionInfo | undefined;
  private _error: unknown;
  private _progress: FlashProgress | undefined;
  private _baud = DEFAULT_BAUD;
  private listeners = new Set<SessionListener>();
  private taskControllers = new Set<AbortController>();
  private readonly now: () => number;
  private unsubs: (() => void)[] = [];

  constructor(init: SessionInit) {
    this.id = init.id;
    this.driver = init.driver;
    this.now = init.now ?? (() => Date.now());
    this.unsubs.push(
      this.log.subscribe((line) => {
        if (line) this.emit({ type: 'log', line });
      }),
      this.lock.subscribe((busy) => this.emit({ type: 'busy', busy })),
      this.driver.onLost(() => this.markLost()),
    );
  }

  /* ----------------------------------------------------------------- state */

  get status(): SessionStatus {
    return this._status;
  }
  get phase(): SessionPhase {
    return this._phase;
  }
  get info(): SessionInfo | undefined {
    return this._info;
  }
  get error(): unknown {
    return this._error;
  }
  get progress(): FlashProgress | undefined {
    return this._progress;
  }
  get busy(): BusyInfo | undefined {
    return this.lock.holder;
  }
  get simulated(): boolean {
    return this.driver.kind === 'simulated';
  }
  get portLabel(): string {
    return this.driver.portLabel;
  }
  /** Last speed used for a loader connection. */
  get baud(): number {
    return this._baud;
  }
  get usable(): boolean {
    return this._status === 'connected' || this._status === 'error' || this._status === 'connecting';
  }

  /** Subscribe to the event stream (phase, progress, log, busy, info, status, lost). */
  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  /** Alias kept for readability at call sites: `session.events.subscribe(...)`. */
  readonly events = { subscribe: (l: SessionListener) => this.subscribe(l) };

  private emit(event: SessionEvent): void {
    for (const fn of [...this.listeners]) fn(event);
  }
  private setStatus(status: SessionStatus): void {
    if (this._status === status) return;
    this._status = status;
    this.emit({ type: 'status', status });
  }
  private setPhase(phase: SessionPhase): void {
    if (this._phase === phase) return;
    this._phase = phase;
    this.emit({ type: 'phase', phase });
  }
  private setProgress(progress: FlashProgress | undefined): void {
    this._progress = progress;
    this.emit({ type: 'progress', progress });
  }

  /* ----------------------------------------------------------- the lock API */

  /**
   * Runs `fn` with exclusive access to the bootloader (esptool-js `ESPLoader`). The loader is connected on
   * demand; any monitor / REPL holding the port is asked to stop first (unless `preempt: false`).
   */
  async withLoader<T>(fn: (loader: LoaderApi, ctx: TaskContext) => Promise<T>, options: TaskOptions = {}): Promise<T> {
    return this.runTask('loader', options, async (ctx) => {
      const baud = options.baud ?? this._baud;
      const loader = await this.driver.enterLoader(baud, ctx);
      this._baud = baud;
      return fn(loader, ctx);
    });
  }

  /**
   * Runs `fn` with exclusive plain-serial access. The channel implements the shared `ByteChannel` contract
   * (`write`, `read(timeoutMs)` -> bytes | null, `hardReset`, `signal`) plus `onData` for push consumers.
   */
  async withRaw<T>(fn: (port: RawChannel, ctx: TaskContext) => Promise<T>, options: TaskOptions = {}): Promise<T> {
    return this.runTask('raw', options, async (ctx) => {
      const port = await this.driver.enterRaw(options.baud ?? 115200, ctx);
      try {
        return await fn(port, ctx);
      } finally {
        await this.driver.leaveRaw();
      }
    });
  }

  private async runTask<T>(kind: 'loader' | 'raw', options: TaskOptions, body: (ctx: DriverContext) => Promise<T>): Promise<T> {
    if (this._status === 'closed' || this._status === 'lost') throw new SessionError('closed', 'The session is closed');
    const lease: Lease = await this.lock.acquire({
      owner: options.owner ?? (kind === 'loader' ? 'task' : 'serial'),
      kind,
      ...(options.wait !== undefined ? { wait: options.wait } : {}),
      preempt: options.preempt ?? true,
      preemptible: options.preemptible ?? false,
      ...(options.signal ? { signal: options.signal } : {}),
    });
    const controller = new AbortController();
    this.taskControllers.add(controller);
    const signals = [lease.signal, controller.signal, ...(options.signal ? [options.signal] : [])];
    const ctx: DriverContext = { log: this.log, signal: AbortSignal.any(signals) };
    try {
      return await body(ctx);
    } finally {
      this.taskControllers.delete(controller);
      lease.release();
    }
  }

  /** Stops whatever task is running (flash, backup, REPL...). Flashing leaves the board safe (see `flash`). */
  cancel(): void {
    for (const c of this.taskControllers) c.abort(new CancelledError());
  }

  /* ---------------------------------------------------------------- detect */

  /** Resets the board into its bootloader and reads its details. Safe to call again to re-detect. */
  async detect(baud: number = this._baud): Promise<SessionInfo> {
    this._error = undefined;
    this.setStatus('connecting');
    this.setPhase('connecting');
    this._baud = baud;
    try {
      const info = await this.runTask('loader', { owner: 'detect' }, (ctx) => this.driver.detect(baud, ctx));
      this._info = info;
      this.emit({ type: 'info', info });
      this.log.ok(`Connected: ${info.description}`);
      this.setStatus('connected');
      this.setPhase('detected');
      return info;
    } catch (e) {
      this._error = e;
      if (this._status !== 'lost' && this._status !== 'closed') {
        this.setStatus('error');
        this.setPhase('error');
      }
      this.log.error(errorMessage(e));
      throw e;
    }
  }

  /* ----------------------------------------------------------------- flash */

  /**
   * Optional backup, optional erase, write + verify, reset. Reports progress as events. Never throws: the
   * result says whether it worked, was cancelled, or failed. On cancel or failure the board is reset out of the
   * bootloader (best effort) and the port is freed, so it is never left waiting in download mode.
   */
  async flash(parts: readonly PlanPart[], options: FlashRunOptions): Promise<FlashResult> {
    const start = this.now();
    const totalBytes = parts.reduce((sum, p) => sum + p.data.length, 0);
    const tracker = new ProgressTracker(totalBytes, start);
    const sizes = parts.map((p) => p.data.length);
    const fractions = parts.map(() => 0);
    let usedBaud = options.baud;
    let backupBytes: number | undefined;
    let loaderRef: LoaderApi | undefined;

    const report = (step: FlashStep, fraction: number, partIndex?: number): void => {
      const snap = tracker.update(step === 'write' ? fraction : 0, this.now());
      this.setProgress({
        step,
        fraction: step === 'write' ? snap.fraction : fraction,
        bytes: step === 'write' ? snap.bytes : 0,
        totalBytes,
        bytesPerSec: step === 'write' ? snap.bytesPerSec : 0,
        etaSec: step === 'write' ? snap.etaSec : undefined,
        ...(partIndex !== undefined ? { partIndex } : {}),
      });
    };

    this._error = undefined;
    this.setPhase('flashing');
    report('connect', 0);
    try {
      await this.withLoader(
        async (loader, ctx) => {
          loaderRef = loader;
          const check = (): void => {
            if (ctx.signal.aborted) throw new CancelledError();
          };
          check();
          if (options.backup) {
            const flashBytes = loader.info.flashBytes;
            if (!flashBytes) throw new SessionError('backup_size_unknown', 'The flash size is unknown, so a full backup is not possible');
            report('backup', 0);
            this.log.info(`--- backup: reading ${flashBytes} bytes ---`);
            const data = await loader.readFlash(0, flashBytes, (f) => {
              check();
              report('backup', f);
            });
            backupBytes = data.length;
            check();
            await options.onBackup?.(data, loader.info);
            this.log.ok(`Backup finished (${data.length} bytes)`);
          }
          check();
          this.log.info(`--- flashing ${parts.map((p) => p.name).join(', ')} ---`);
          await loader.flash(
            parts,
            { eraseAll: options.eraseAll, baud: options.baud },
            {
              onPhase: (phase) => {
                check();
                this.log.info(`phase: ${phase}`);
                if (phase === 'connect') report('connect', 0);
                else if (phase === 'erase') report('erase', 0);
                else if (phase === 'write') report('write', 0, 0);
                else {
                  report('reset', 1);
                  this.setPhase('verifying');
                }
              },
              onProgress: (index, fraction) => {
                check();
                fractions[index] = fraction;
                const done = sizes.reduce((sum, size, i) => sum + size * (fractions[i] ?? 0), 0);
                report('write', totalBytes > 0 ? done / totalBytes : 1, index);
                if (totalBytes > 0 && done / totalBytes >= 1) this.setPhase('verifying');
              },
            },
          );
          usedBaud = loader.baud;
        },
        { owner: 'flash', baud: options.baud },
      );
      this.setProgress(undefined);
      this.setPhase('done');
      this.log.ok('Flashing finished and verified. Board reset.');
      await this.driver.release();
      return { ok: true, cancelled: false, baud: usedBaud, durationMs: this.now() - start, ...(backupBytes !== undefined ? { backupBytes } : {}) };
    } catch (e) {
      const cancelled = (e as { name?: string } | null)?.name === 'AbortError';
      this.setProgress(undefined);
      if (this._status === 'lost' || this._status === 'closed') {
        this.setPhase('error');
      } else if (cancelled) {
        this.log.warn('Stopped by the user. The board was reset; the firmware may be incomplete, flash it again.');
        this.setPhase(this._info ? 'detected' : 'idle');
        await loaderRef?.hardReset().catch(() => undefined);
        await this.driver.release();
      } else {
        this._error = e;
        this.log.error(`Flashing failed: ${errorMessage(e)}`);
        this.setPhase('error');
        await loaderRef?.hardReset().catch(() => undefined);
        await this.driver.release();
      }
      return { ok: false, cancelled, baud: usedBaud, durationMs: this.now() - start, error: e, ...(backupBytes !== undefined ? { backupBytes } : {}) };
    }
  }

  /* ------------------------------------------------------------ end of life */

  /** The board disappeared (USB unplugged). Pending tasks are aborted. */
  markLost(): void {
    if (this._status === 'lost' || this._status === 'closed') return;
    this.lock.close();
    this.cancel();
    this.setStatus('lost');
    this.setPhase('error');
    this.setProgress(undefined);
    this.log.error('The board was unplugged.');
    this.emit({ type: 'lost' });
    void this.driver.release().catch(() => undefined);
  }

  /** Frees the port and ends the session. */
  async close(): Promise<void> {
    if (this._status === 'closed') return;
    this.lock.close();
    this.cancel();
    this.setStatus('closed');
    this.setPhase('idle');
    this.setProgress(undefined);
    this.log.info('--- disconnected ---');
    try {
      await this.driver.release();
    } finally {
      for (const u of this.unsubs.splice(0)) u();
    }
  }
}
