/**
 * MicroPython raw REPL client over a `ByteChannel`.
 *
 * Protocol (see micropython/tools/pyboard.py and docs.micropython.org/en/latest/reference/repl.html):
 *   Ctrl-C Ctrl-C  interrupt a running program        Ctrl-A  enter raw REPL ("raw REPL; CTRL-B to exit\r\n>")
 *   code + Ctrl-D  execute ("OK", stdout, Ctrl-D, stderr, Ctrl-D, ">")      Ctrl-B  back to the friendly REPL
 *   Ctrl-E 'A' Ctrl-A  raw-paste handshake: reply "R\x01"+window(u16 LE) = supported, "R\x00" = understood but
 *   unsupported; the device then sends 0x01 each time it frees `window` bytes, and 0x04 acknowledges the end.
 *
 * Behaviour: partial reads are buffered, every wait has a deadline, cancellation comes from `channel.signal`, and
 * the code we send is never logged (it may contain a Wi-Fi password).
 */
import type { ByteChannel } from '../contracts';
import {
  classifyNoRepl,
  NoReplError,
  RemoteError,
  ReplAbortedError,
  ReplBusyError,
  ReplProtocolError,
  ReplTimeoutError,
} from './errors';

const CTRL_A = 0x01;
const CTRL_B = 0x02;
const CTRL_C = 0x03;
const CTRL_D = 0x04;
const CTRL_E = 0x05;
const CR = 0x0d;

const enc = new TextEncoder();
const bytesOf = (s: string): Uint8Array => enc.encode(s);
const BANNER = bytesOf('raw REPL; CTRL-B to exit\r\n');
const SOFT_REBOOT = bytesOf('soft reboot\r\n');
const EOT = new Uint8Array([CTRL_D]);
const PROMPT = bytesOf('>');
const OK = bytesOf('OK');

const decodeLoose = (b: Uint8Array): string => new TextDecoder('utf-8').decode(b);

function concat(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const endsWith = (b: Uint8Array, tail: readonly number[]): boolean =>
  b.length >= tail.length && tail.every((v, i) => b[b.length - tail.length + i] === v);

/** Buffered, deadline-aware reader on top of `ByteChannel.read`. */
class ByteReader {
  private data = new Uint8Array(4096);
  private start = 0;
  private end = 0;

  constructor(private readonly channel: ByteChannel) {}

  get length(): number {
    return this.end - this.start;
  }

  private push(chunk: Uint8Array): void {
    if (this.end + chunk.length > this.data.length) {
      const live = this.end - this.start;
      const needed = live + chunk.length;
      if (needed > this.data.length / 2) {
        const next = new Uint8Array(Math.max(needed * 2, 4096));
        next.set(this.data.subarray(this.start, this.end));
        this.data = next;
      } else {
        this.data.copyWithin(0, this.start, this.end);
      }
      this.start = 0;
      this.end = live;
    }
    this.data.set(chunk, this.end);
    this.end += chunk.length;
  }

  /** Reads one more chunk. false = nothing arrived in time. Throws ReplAbortedError when cancelled. */
  async fill(timeoutMs: number): Promise<boolean> {
    if (this.channel.signal.aborted) throw new ReplAbortedError();
    const chunk = await this.channel.read(Math.max(0, Math.floor(timeoutMs)));
    if (this.channel.signal.aborted) throw new ReplAbortedError();
    if (!chunk || chunk.length === 0) return false;
    this.push(chunk);
    return true;
  }

  /** Index of `seq` relative to the buffer start, or -1. */
  indexOf(seq: Uint8Array, from = 0): number {
    const n = seq.length;
    outer: for (let i = this.start + from; i + n <= this.end; i++) {
      for (let j = 0; j < n; j++) if (this.data[i + j] !== seq[j]) continue outer;
      return i - this.start;
    }
    return -1;
  }

  take(n: number): Uint8Array {
    const out = this.data.slice(this.start, this.start + n);
    this.start += n;
    if (this.start === this.end) this.start = this.end = 0;
    return out;
  }

  takeAll(): Uint8Array {
    return this.take(this.length);
  }

  peekAll(): Uint8Array {
    return this.data.slice(this.start, this.end);
  }

  /** Consumes through `seq` (inclusive) and returns everything consumed. */
  async until(seq: Uint8Array, timeoutMs: number, phase: string): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    let from = 0;
    for (;;) {
      const idx = this.indexOf(seq, from);
      if (idx >= 0) return this.take(idx + seq.length);
      from = Math.max(0, this.length - seq.length + 1);
      const left = deadline - Date.now();
      if (left <= 0) throw new ReplTimeoutError(phase, decodeLoose(this.peekAll()));
      await this.fill(left);
    }
  }

  async exact(n: number, timeoutMs: number, phase: string): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    while (this.length < n) {
      const left = deadline - Date.now();
      if (left <= 0) throw new ReplTimeoutError(phase, decodeLoose(this.peekAll()));
      await this.fill(left);
    }
    return this.take(n);
  }

  /** Discards (and returns) everything until the line is quiet for `quietMs` (at most `maxMs` in total). */
  async drain(quietMs: number, maxMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + maxMs;
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      if (!(await this.fill(Math.min(quietMs, left)))) break;
    }
    return this.takeAll();
  }
}

export type ReplMode = 'unknown' | 'raw' | 'friendly';

export interface RawReplOptions {
  /** Try raw-paste (flow-controlled, fast) and fall back to classic raw automatically. Default true. */
  rawPaste?: boolean;
  /** Classic raw mode: bytes per write (the board has no flow control). Default 256 (as pyboard.py). */
  classicChunkSize?: number;
  /** Classic raw mode: pause between writes in ms. Default 10 (as pyboard.py). */
  classicChunkDelayMs?: number;
  /** Total time allowed for one `exec` when the caller gives none. Default 15000. */
  defaultTimeoutMs?: number;
  /** Time to wait for the raw REPL banner per attempt. Default 2500. */
  enterTimeoutMs?: number;
}

export interface ExecOptions {
  /** Max time to wait for the program to finish (ms). Default `defaultTimeoutMs`. */
  timeoutMs?: number;
  /** Called with each decoded piece of stdout while the program runs. */
  onStdout?: (text: string) => void;
}

export interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
}

export interface ExecOutcome extends ExecResult {
  /** Set when stderr was not empty (the Python exception). */
  readonly error: RemoteError | undefined;
}

export interface StreamResult extends ExecOutcome {
  /** The user stopped the program (Ctrl-C) and it ended. */
  readonly stopped: boolean;
  /** Control could not be regained after stopping: the board needs `enter()`/reset. */
  readonly lost: boolean;
}

export interface RawStream {
  /** Interrupts the program (Ctrl-C) and resolves when it has ended (or after the grace period). */
  stop(): Promise<void>;
  /** Always resolves (never rejects for Python errors); rejects only for transport failures / cancellation. */
  readonly done: Promise<StreamResult>;
}

interface StreamCtl {
  stopRequested: boolean;
  graceDeadline: number | undefined;
  nextCtrlC: number;
  started: Promise<void>;
}

const delay = (ms: number): Promise<void> => (ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));

export class RawRepl {
  private readonly rd: ByteReader;
  private readonly opts: Required<RawReplOptions>;
  private modeValue: ReplMode = 'unknown';
  private pasteUnsupported = false;
  private promptPending = false;
  private streaming = false;
  private lock: Promise<unknown> = Promise.resolve();

  constructor(
    readonly channel: ByteChannel,
    options: RawReplOptions = {},
  ) {
    this.rd = new ByteReader(channel);
    this.opts = {
      rawPaste: options.rawPaste ?? true,
      classicChunkSize: options.classicChunkSize ?? 256,
      classicChunkDelayMs: options.classicChunkDelayMs ?? 10,
      defaultTimeoutMs: options.defaultTimeoutMs ?? 15000,
      enterTimeoutMs: options.enterTimeoutMs ?? 2500,
    };
  }

  /** Creates the client and enters raw REPL mode (throws NoReplError if the board is not running MicroPython). */
  static async open(channel: ByteChannel, options: RawReplOptions = {}): Promise<RawRepl> {
    const repl = new RawRepl(channel, options);
    await repl.enter();
    return repl;
  }

  get mode(): ReplMode {
    return this.modeValue;
  }

  /** undefined until the first exec tried it. */
  get rawPasteSupported(): boolean | undefined {
    if (!this.opts.rawPaste) return false;
    return this.pasteUnsupported ? false : this.pasteUsedOnce ? true : undefined;
  }
  private pasteUsedOnce = false;

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(() => fn());
    this.lock = next.catch(() => undefined);
    return next;
  }

  // ---- mode control -------------------------------------------------------------------------------------------

  /** Ctrl-C twice and drain whatever the board prints. Leaves the REPL in an unknown mode. */
  interrupt(): Promise<void> {
    return this.serial(async () => {
      await this.interruptInner();
    });
  }

  private async interruptInner(): Promise<Uint8Array> {
    await this.channel.write(new Uint8Array([CR, CTRL_C, CTRL_C]));
    this.modeValue = 'unknown';
    return this.rd.drain(120, 800);
  }

  /** Enters raw REPL (interrupting any running program first). Optionally soft-resets to clear the namespace. */
  enter(options: { softReset?: boolean } = {}): Promise<void> {
    return this.serial(() => this.enterInner(options.softReset ?? false));
  }

  private async enterInner(softReset: boolean): Promise<void> {
    let seen: Uint8Array = new Uint8Array(0);
    let ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      seen = concat([seen, await this.interruptInner()]);
      await this.channel.write(new Uint8Array([CR, CTRL_A]));
      try {
        await this.rd.until(BANNER, this.opts.enterTimeoutMs, 'raw-banner');
        ok = true;
      } catch (e) {
        if (!(e instanceof ReplTimeoutError)) throw e;
        seen = concat([seen, this.rd.takeAll()]);
      }
    }
    if (!ok) {
      const text = decodeLoose(seen);
      throw new NoReplError(classifyNoRepl(text), text);
    }
    this.modeValue = 'raw';
    this.promptPending = true;
    await this.consumePrompt(1000);
    if (softReset) await this.softResetInner();
  }

  private async consumePrompt(timeoutMs: number): Promise<void> {
    if (!this.promptPending) return;
    try {
      await this.rd.until(PROMPT, timeoutMs, 'prompt');
      this.promptPending = false;
    } catch (e) {
      if (!(e instanceof ReplTimeoutError)) throw e;
    }
  }

  /** Ctrl-B: back to the friendly REPL (">>> "). */
  exit(): Promise<void> {
    return this.serial(() => this.exitInner());
  }

  private async exitInner(): Promise<void> {
    await this.channel.write(new Uint8Array([CTRL_B]));
    try {
      await this.rd.until(bytesOf('>>> '), 1500, 'friendly-prompt');
    } catch (e) {
      if (!(e instanceof ReplTimeoutError)) throw e;
    }
    this.rd.takeAll();
    this.modeValue = 'friendly';
    this.promptPending = false;
  }

  /**
   * Soft reset (Ctrl-D). `raw`: stays in raw mode with a fresh interpreter (boot.py ran, main.py did not).
   * `run`: leaves the REPL so main.py starts normally; the REPL is then 'friendly'/unknown and you should read the
   * output with the serial monitor.
   */
  softReset(kind: 'raw' | 'run' = 'raw'): Promise<void> {
    return this.serial(async () => {
      if (kind === 'raw') {
        if (this.modeValue !== 'raw') await this.enterInner(false);
        await this.softResetInner();
      } else {
        if (this.modeValue === 'raw') await this.exitInner();
        await this.channel.write(new Uint8Array([CTRL_D]));
        try {
          await this.rd.until(SOFT_REBOOT, 2500, 'soft-reboot');
        } catch (e) {
          if (!(e instanceof ReplTimeoutError)) throw e;
        }
        this.modeValue = 'unknown';
      }
    });
  }

  private async softResetInner(): Promise<void> {
    await this.channel.write(new Uint8Array([CTRL_D]));
    await this.rd.until(SOFT_REBOOT, 3000, 'soft-reboot');
    try {
      await this.rd.until(BANNER, 6000, 'raw-banner-after-reset');
    } catch (e) {
      if (!(e instanceof ReplTimeoutError)) throw e;
      // boot.py is busy (e.g. waiting for Wi-Fi): interrupt it and try once more.
      await this.channel.write(new Uint8Array([CTRL_C, CTRL_C]));
      await this.rd.until(BANNER, 4000, 'raw-banner-after-reset');
    }
    this.modeValue = 'raw';
    this.promptPending = true;
    this.pasteUsedOnce = false;
    await this.consumePrompt(1000);
  }

  /** Hardware reset through the transport (EN pin), when it supports it. The REPL mode becomes unknown. */
  async hardReset(): Promise<void> {
    if (!this.channel.hardReset) throw new ReplProtocolError('This transport cannot reset the board');
    await this.serial(async () => {
      await this.channel.hardReset?.();
      this.modeValue = 'unknown';
      this.promptPending = false;
      this.rd.takeAll();
    });
  }

  // ---- exec ----------------------------------------------------------------------------------------------------

  /** Runs code and returns its output; throws RemoteError if Python raised. */
  async exec(code: string, options: ExecOptions = {}): Promise<ExecResult> {
    const r = await this.execCapture(code, options);
    if (r.error) throw r.error;
    return { stdout: r.stdout, stderr: r.stderr };
  }

  /** Like `exec` but a Python exception is returned in `error` instead of being thrown. */
  execCapture(code: string, options: ExecOptions = {}): Promise<ExecOutcome> {
    if (this.streaming) return Promise.reject(new ReplBusyError());
    return this.serial(async () => {
      const timeoutMs = options.timeoutMs ?? this.opts.defaultTimeoutMs;
      await this.prepare();
      await this.submit(code);
      const deadline = Date.now() + timeoutMs;
      let stdoutBytes: Uint8Array;
      try {
        stdoutBytes = await this.readUntilEot('stdout', deadline, options.onStdout, true);
      } catch (e) {
        if (e instanceof ReplTimeoutError) await this.recover();
        throw e;
      }
      const stderrBytes = await this.readStderr(deadline);
      return this.outcome(stdoutBytes, stderrBytes);
    });
  }

  /** Runs code whose last stdout line is JSON and parses it. */
  async execJson<T>(code: string, options: ExecOptions = {}): Promise<T> {
    const { stdout } = await this.exec(code, options);
    const line = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l !== '')
      .pop();
    if (line === undefined) throw new ReplProtocolError('The board returned no data');
    try {
      return JSON.parse(line) as T;
    } catch {
      throw new ReplProtocolError(`The board returned malformed data: ${line.slice(0, 80)}`);
    }
  }

  private outcome(stdoutBytes: Uint8Array, stderrBytes: Uint8Array): ExecOutcome {
    const stdout = decodeLoose(stdoutBytes);
    const stderr = decodeLoose(stderrBytes);
    return { stdout, stderr, error: stderr.trim() === '' ? undefined : new RemoteError(stderr) };
  }

  /** Raw mode must be active and the previous prompt consumed. */
  private async prepare(): Promise<void> {
    if (this.modeValue !== 'raw') await this.enterInner(false);
    if (this.promptPending) {
      await this.consumePrompt(2000);
      if (this.promptPending) await this.enterInner(false); // lost sync: start over
    }
  }

  private async readStderr(deadline: number): Promise<Uint8Array> {
    let err: Uint8Array;
    try {
      err = await this.readUntilEot('stderr', Math.max(deadline, Date.now() + 2000));
    } catch (e) {
      if (e instanceof ReplTimeoutError) this.modeValue = 'unknown';
      throw e;
    }
    this.promptPending = true;
    await this.consumePrompt(2000);
    return err;
  }

  /** Collects bytes until the next Ctrl-D (consumed, not returned). */
  private async readUntilEot(
    phase: string,
    deadline: number,
    onText?: (t: string) => void,
    collect = true,
    ctl?: StreamCtl,
  ): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    const dec = new TextDecoder('utf-8');
    const emit = (chunk: Uint8Array, final: boolean): void => {
      if (!onText) return;
      const t = dec.decode(chunk, { stream: !final });
      if (t !== '') onText(t);
    };
    for (;;) {
      const idx = this.rd.indexOf(EOT);
      if (idx >= 0) {
        const chunk = this.rd.take(idx);
        this.rd.take(1);
        if (collect) parts.push(chunk);
        emit(chunk, true);
        return concat(parts);
      }
      if (this.rd.length > 0) {
        const chunk = this.rd.takeAll();
        if (collect) parts.push(chunk);
        emit(chunk, false);
      }
      const now = Date.now();
      let limit = deadline;
      if (ctl?.graceDeadline !== undefined) limit = Math.min(limit, ctl.graceDeadline);
      if (now >= limit) throw new ReplTimeoutError(phase, decodeLoose(concat(parts)));
      if (ctl?.stopRequested && now >= ctl.nextCtrlC) {
        ctl.nextCtrlC = now + 1000;
        await this.channel.write(new Uint8Array([CTRL_C]));
      }
      await this.rd.fill(Math.min(limit - now, 200));
    }
  }

  /** After a timeout: try to interrupt the program and get back to a clean raw prompt. */
  private async recover(): Promise<void> {
    try {
      await this.channel.write(new Uint8Array([CTRL_C]));
      const data = await this.rd.drain(400, 3000);
      if (endsWith(data, [CTRL_D, 0x3e])) {
        this.modeValue = 'raw';
        this.promptPending = false;
      } else {
        this.modeValue = 'unknown';
      }
    } catch {
      this.modeValue = 'unknown';
    }
  }

  // ---- sending code --------------------------------------------------------------------------------------------

  private async submit(code: string): Promise<void> {
    const bytes = bytesOf(code);
    if (this.opts.rawPaste && !this.pasteUnsupported) {
      const outcome = await this.tryRawPaste(bytes);
      if (outcome === 'sent') {
        this.pasteUsedOnce = true;
        return;
      }
    }
    await this.sendClassic(bytes);
  }

  /** Returns 'sent' when the whole program went through raw-paste, 'unsupported' to fall back to classic. */
  private async tryRawPaste(bytes: Uint8Array): Promise<'sent' | 'unsupported'> {
    await this.channel.write(new Uint8Array([CTRL_E, 0x41, CTRL_A]));
    let head: Uint8Array;
    try {
      head = await this.rd.exact(2, 1500, 'raw-paste-handshake');
    } catch (e) {
      if (!(e instanceof ReplTimeoutError)) throw e;
      this.pasteUnsupported = true;
      return 'unsupported';
    }
    if (head[0] === 0x52 /* R */ && head[1] === 0x00) {
      this.pasteUnsupported = true; // understood, but disabled in this firmware
      return 'unsupported';
    }
    if (!(head[0] === 0x52 && head[1] === 0x01)) {
      // Old firmware: Ctrl-A re-entered raw mode and printed the banner ("ra" is what we consumed).
      this.pasteUnsupported = true;
      try {
        await this.rd.until(PROMPT, 1500, 'raw-banner');
      } catch (e) {
        if (!(e instanceof ReplTimeoutError)) throw e;
      }
      return 'unsupported';
    }
    const w = await this.rd.exact(2, 1500, 'raw-paste-window');
    const windowSize = (w[0] ?? 0) | ((w[1] ?? 0) << 8);
    if (windowSize === 0) throw new ReplProtocolError('The board reported an empty raw-paste window');
    let remain = windowSize;
    let i = 0;
    let abrupt = false;
    while (i < bytes.length && !abrupt) {
      while (remain === 0 || this.rd.length > 0) {
        if (this.rd.length === 0 && !(await this.rd.fill(5000))) throw new ReplTimeoutError('raw-paste-window-update');
        const b = this.rd.take(1)[0];
        if (b === CTRL_A) remain += windowSize;
        else if (b === CTRL_D) {
          abrupt = true; // the device aborted (e.g. Ctrl-C / out of memory): acknowledge and read the error
          break;
        } else throw new ReplProtocolError(`Unexpected byte 0x${(b ?? 0).toString(16)} during raw-paste`);
      }
      if (abrupt) break;
      const n = Math.min(remain, bytes.length - i);
      await this.channel.write(bytes.subarray(i, i + n));
      remain -= n;
      i += n;
    }
    await this.channel.write(EOT);
    if (!abrupt) await this.rd.until(EOT, 8000, 'raw-paste-ack');
    return 'sent';
  }

  private async sendClassic(bytes: Uint8Array): Promise<void> {
    const { classicChunkSize: size, classicChunkDelayMs: pause } = this.opts;
    for (let i = 0; i < bytes.length; i += size) {
      await this.channel.write(bytes.subarray(i, Math.min(i + size, bytes.length)));
      if (i + size < bytes.length) await delay(pause);
    }
    await this.channel.write(EOT);
    try {
      await this.rd.until(OK, 3000, 'exec-ack');
    } catch (e) {
      if (e instanceof ReplTimeoutError) this.modeValue = 'unknown';
      throw e;
    }
  }

  // ---- streaming -----------------------------------------------------------------------------------------------

  /**
   * Runs a (possibly endless) program and reports output as it arrives. Exec calls are rejected with
   * ReplBusyError until it ends. `stop()` sends Ctrl-C.
   */
  stream(code: string, options: { onOutput?: (text: string) => void; maxMs?: number } = {}): RawStream {
    if (this.streaming) throw new ReplBusyError();
    this.streaming = true;
    let signalStarted: () => void = () => undefined;
    const ctl: StreamCtl = {
      stopRequested: false,
      graceDeadline: undefined,
      nextCtrlC: 0,
      started: new Promise<void>((r) => {
        signalStarted = r;
      }),
    };
    const done: Promise<StreamResult> = this.serial(async () => {
      try {
        if (ctl.stopRequested) {
          return { stdout: '', stderr: '', error: undefined, stopped: true, lost: false };
        }
        await this.prepare();
        await this.submit(code);
        signalStarted();
        let tail = '';
        const keep = (t: string): void => {
          tail += t;
          if (tail.length > 262144) tail = tail.slice(-131072);
          options.onOutput?.(t);
        };
        const deadline = options.maxMs === undefined ? Number.POSITIVE_INFINITY : Date.now() + options.maxMs;
        let lost = false;
        let stdout: Uint8Array = new Uint8Array(0);
        let stderr: Uint8Array = new Uint8Array(0);
        try {
          stdout = await this.readUntilEot('stdout', deadline, keep, false, ctl);
          stderr = await this.readUntilEot('stderr', Date.now() + 3000, undefined, true, ctl);
          this.promptPending = true;
          await this.consumePrompt(2000);
        } catch (e) {
          if (!(e instanceof ReplTimeoutError)) throw e;
          lost = true;
          this.modeValue = 'unknown';
        }
        const base = this.outcome(stdout, stderr);
        const interrupted = base.error?.isInterrupt === true;
        return {
          stdout: tail,
          stderr: base.stderr,
          error: interrupted && ctl.stopRequested ? undefined : base.error,
          stopped: ctl.stopRequested && !lost,
          lost,
        };
      } finally {
        signalStarted();
        this.streaming = false;
      }
    });
    return {
      done,
      stop: async () => {
        if (ctl.stopRequested) {
          await done.catch(() => undefined);
          return;
        }
        await ctl.started;
        ctl.stopRequested = true;
        ctl.graceDeadline = Date.now() + 4500;
        ctl.nextCtrlC = Date.now() + 1000;
        await this.channel.write(new Uint8Array([CTRL_C]));
        await done.catch(() => undefined);
      },
    };
  }
}
