/**
 * Exclusive lock over one board's serial port. Flashing, the serial monitor and the MicroPython REPL must never
 * touch the port at the same time; whoever holds the lock is visible (`holder`) so the UI can say who is using it.
 *
 * - `acquire` waits in FIFO order unless `wait: false` (then it throws `BusyError` right away).
 * - A holder may be `preemptible` (the monitor is): `acquire(..., { preempt: true })` aborts the holder's
 *   `signal` and waits for it to release. Non-preemptible holders (flashing) are never interrupted.
 */
import type { BusyInfo, LockKind } from './types';

export class BusyError extends Error {
  override name = 'BusyError';
  constructor(readonly holder: BusyInfo) {
    super(`The board is busy: ${holder.owner}`);
  }
}

export class LockClosedError extends Error {
  override name = 'LockClosedError';
  constructor() {
    super('The session was closed');
  }
}

export interface AcquireOptions {
  readonly owner: string;
  readonly kind: LockKind;
  /** Wait for the current holder (default true). When false, throw `BusyError` if the board is taken. */
  readonly wait?: boolean;
  /** Ask a preemptible holder to stop first. */
  readonly preempt?: boolean;
  /** Lets the holder of the new lock be asked to stop by later `preempt` requests. */
  readonly preemptible?: boolean;
  /** Abort while still waiting in the queue. */
  readonly signal?: AbortSignal;
}

export interface Lease {
  readonly owner: string;
  readonly kind: LockKind;
  /** Aborted when someone preempts this holder or the lock is closed (board lost). */
  readonly signal: AbortSignal;
  release(): void;
}

interface Waiter {
  readonly options: AcquireOptions;
  resolve(lease: Lease): void;
  reject(error: unknown): void;
}

export class SessionLock {
  private current: { info: BusyInfo; controller: AbortController } | undefined;
  private queue: Waiter[] = [];
  private closed = false;
  private listeners = new Set<(busy: BusyInfo | undefined) => void>();

  get holder(): BusyInfo | undefined {
    return this.current?.info;
  }

  get waiting(): number {
    return this.queue.length;
  }

  /** Notified whenever the holder changes (including to `undefined`). */
  subscribe(fn: (busy: BusyInfo | undefined) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  acquire(options: AcquireOptions): Promise<Lease> {
    if (this.closed) return Promise.reject(new LockClosedError());
    if (options.signal?.aborted) return Promise.reject(abortError());
    if (!this.current) return Promise.resolve(this.grant(options));

    if (options.wait === false) return Promise.reject(new BusyError(this.current.info));
    if (options.preempt && this.current.info.preemptible) this.current.controller.abort(new Error(`preempted by ${options.owner}`));

    return new Promise<Lease>((resolve, reject) => {
      const waiter: Waiter = { options, resolve, reject };
      this.queue.push(waiter);
      options.signal?.addEventListener(
        'abort',
        () => {
          const i = this.queue.indexOf(waiter);
          if (i >= 0) {
            this.queue.splice(i, 1);
            reject(abortError());
          }
        },
        { once: true },
      );
    });
  }

  /** Runs `fn` while holding the lock; always releases it. */
  async run<T>(options: AcquireOptions, fn: (lease: Lease) => Promise<T>): Promise<T> {
    const lease = await this.acquire(options);
    try {
      return await fn(lease);
    } finally {
      lease.release();
    }
  }

  /** Rejects every waiter and aborts the holder (board unplugged / session closed). */
  close(): void {
    this.closed = true;
    this.current?.controller.abort(new LockClosedError());
    for (const w of this.queue.splice(0)) w.reject(new LockClosedError());
  }

  private grant(options: AcquireOptions): Lease {
    const controller = new AbortController();
    const info: BusyInfo = {
      owner: options.owner,
      kind: options.kind,
      since: Date.now(),
      preemptible: options.preemptible === true,
    };
    this.current = { info, controller };
    let released = false;
    this.emit();
    return {
      owner: options.owner,
      kind: options.kind,
      signal: controller.signal,
      release: () => {
        if (released) return;
        released = true;
        if (this.current?.controller === controller) {
          this.current = undefined;
          this.next();
        }
      },
    };
  }

  private next(): void {
    const waiter = this.queue.shift();
    if (waiter && !this.closed) waiter.resolve(this.grant(waiter.options));
    else this.emit();
  }

  private emit(): void {
    const busy = this.current?.info;
    for (const fn of this.listeners) fn(busy);
  }
}

function abortError(): Error {
  return Object.assign(new Error('Cancelled'), { name: 'AbortError' });
}
