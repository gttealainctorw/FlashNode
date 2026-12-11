/**
 * Transport-independent implementation of `RawChannel` (and therefore of the shared `ByteChannel` contract).
 * Drivers feed it with `push()` and give it a `write` function; consumers use `read(timeout)` (pull, for the
 * REPL) or `onData` (push, for the monitor).
 *
 * `read()` returns `null` on timeout or when the signal aborts: it never throws for those cases.
 */
import type { RawChannel, RawSignals } from './types';

const MAX_QUEUED_BYTES = 256 * 1024;

export interface RawChannelInit {
  readonly baud: number;
  readonly signal: AbortSignal;
  write(data: Uint8Array): Promise<void>;
  setSignals?(signals: RawSignals): Promise<void>;
  hardReset?(): Promise<void>;
}

export class RawChannelImpl implements RawChannel {
  readonly baud: number;
  readonly signal: AbortSignal;
  readonly closed: Promise<{ lost: boolean }>;
  readonly hardReset?: () => Promise<void>;

  private readonly writeFn: (data: Uint8Array) => Promise<void>;
  private readonly signalsFn: ((signals: RawSignals) => Promise<void>) | undefined;
  private readonly listeners = new Set<(chunk: Uint8Array) => void>();
  private queue: Uint8Array[] = [];
  private queued = 0;
  private buffering = false;
  private waiter: ((chunk: Uint8Array | null) => void) | undefined;
  private resolveClosed!: (value: { lost: boolean }) => void;
  private isClosed = false;
  private readonly encoder = new TextEncoder();

  constructor(init: RawChannelInit) {
    this.baud = init.baud;
    this.signal = init.signal;
    this.writeFn = init.write;
    this.signalsFn = init.setSignals;
    if (init.hardReset) this.hardReset = init.hardReset;
    this.closed = new Promise((resolve) => {
      this.resolveClosed = resolve;
    });
    init.signal.addEventListener('abort', () => this.wake(null), { once: true });
  }

  /** Driver side: bytes received from the board. */
  push(chunk: Uint8Array): void {
    if (this.isClosed || chunk.length === 0) return;
    for (const fn of this.listeners) fn(chunk);
    if (this.waiter) {
      this.wake(chunk);
    } else if (this.buffering) {
      this.queue.push(chunk);
      this.queued += chunk.length;
      while (this.queued > MAX_QUEUED_BYTES && this.queue.length > 1) this.queued -= this.queue.shift()!.length;
    }
  }

  /** Driver side: the port closed (`lost` when it was not requested). */
  close(lost = false): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.wake(null);
    this.listeners.clear();
    this.resolveClosed({ lost });
  }

  onData(listener: (chunk: Uint8Array) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async write(data: Uint8Array | string): Promise<void> {
    if (this.isClosed) throw new Error('The serial port is closed');
    await this.writeFn(typeof data === 'string' ? this.encoder.encode(data) : data);
  }

  async setSignals(signals: RawSignals): Promise<void> {
    if (!this.signalsFn) throw new Error('This transport cannot drive DTR/RTS');
    await this.signalsFn(signals);
  }

  read(timeoutMs: number): Promise<Uint8Array | null> {
    this.buffering = true;
    const queued = this.queue.shift();
    if (queued) {
      this.queued -= queued.length;
      return Promise.resolve(queued);
    }
    if (this.isClosed || this.signal.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.wake(null), Math.max(0, timeoutMs));
      this.waiter = (chunk) => {
        clearTimeout(timer);
        this.waiter = undefined;
        resolve(chunk);
      };
    });
  }

  private wake(chunk: Uint8Array | null): void {
    this.waiter?.(chunk);
  }
}
