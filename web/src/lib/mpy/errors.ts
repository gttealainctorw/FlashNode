/**
 * Typed errors for the MicroPython REPL layer, plus the parser that turns a Python traceback into data.
 * UI code switches on `code` (stable) and shows i18n text; `message` is English for logs only.
 */

export type ReplErrorCode = 'no-repl' | 'timeout' | 'aborted' | 'protocol' | 'remote' | 'busy';

export class ReplError extends Error {
  readonly code: ReplErrorCode;
  constructor(code: ReplErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** Why no MicroPython prompt could be reached. */
export type NoReplReason =
  | 'rom-download' // ESP ROM bootloader waiting for download (BOOT held / strapping)
  | 'empty-flash' // bootloader found no valid app: nothing flashed yet
  | 'crash-loop' // panic / Guru Meditation / reboot loop
  | 'other-firmware' // the board prints text but it is not a MicroPython REPL (ESPHome, WLED, Arduino...)
  | 'unresponsive' // REPL banner seen but raw mode never answered (stuck in a tight loop, etc.)
  | 'silent'; // nothing came back at all

export class NoReplError extends ReplError {
  override name = 'NoReplError';
  readonly reason: NoReplReason;
  /** Up to 400 chars of what the board printed, for diagnostics (never contains secrets we sent). */
  readonly sample: string;
  constructor(reason: NoReplReason, sample = '') {
    super('no-repl', `No MicroPython REPL (${reason})`);
    this.reason = reason;
    this.sample = sample.slice(-400);
  }
}

export class ReplTimeoutError extends ReplError {
  override name = 'ReplTimeoutError';
  /** Which protocol step timed out, e.g. 'raw-banner', 'exec-ack', 'stdout'. */
  readonly phase: string;
  /** Output received before the timeout (decoded), useful to show progress of a long program. */
  readonly partial: string;
  constructor(phase: string, partial = '') {
    super('timeout', `Timed out waiting for the board (${phase})`);
    this.phase = phase;
    this.partial = partial;
  }
}

/** Same `name` as CancelledError so `classifyError()` maps it to 'cancelled'. */
export class ReplAbortedError extends ReplError {
  override name = 'AbortError';
  constructor() {
    super('aborted', 'Cancelled');
  }
}

export class ReplProtocolError extends ReplError {
  override name = 'ReplProtocolError';
  constructor(message: string) {
    super('protocol', message);
  }
}

export class ReplBusyError extends ReplError {
  override name = 'ReplBusyError';
  constructor() {
    super('busy', 'A program is already running on this REPL; stop it first');
  }
}

export interface TracebackFrame {
  readonly file: string;
  readonly line: number;
  readonly fn?: string;
}

export interface ParsedTraceback {
  /** Exception class, e.g. 'OSError', 'KeyboardInterrupt'. '' if the text had no recognisable last line. */
  readonly type: string;
  /** Text after "Type: ", without the type. */
  readonly message: string;
  readonly frames: readonly TracebackFrame[];
  /** All non-empty lines, as received. */
  readonly lines: readonly string[];
  /** Numeric errno when the message looks like "[Errno 2] ENOENT". */
  readonly errno?: number;
}

const FRAME_RE = /^\s*File "([^"]*)", line (\d+)(?:, in (.+))?$/;
const LAST_RE = /^([A-Za-z_][\w.]*)(?::\s?(.*))?$/;

export function parseTraceback(text: string): ParsedTraceback {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const frames: TracebackFrame[] = [];
  for (const l of lines) {
    const m = FRAME_RE.exec(l);
    if (m) frames.push({ file: m[1] ?? '', line: Number(m[2]), ...(m[3] ? { fn: m[3] } : {}) });
  }
  let type = '';
  let message = '';
  const last = lines[lines.length - 1] ?? '';
  const lm = LAST_RE.exec(last);
  if (lm && !FRAME_RE.test(last) && last !== 'Traceback (most recent call last):') {
    type = lm[1] ?? '';
    message = (lm[2] ?? '').trim();
  }
  const em = /\[Errno (-?\d+)\]/.exec(message);
  return { type, message, frames, lines, ...(em ? { errno: Number(em[1]) } : {}) };
}

/** An exception raised by the code running on the board (stderr of the raw REPL). */
export class RemoteError extends ReplError {
  override name = 'RemoteError';
  readonly type: string;
  readonly remoteMessage: string;
  readonly frames: readonly TracebackFrame[];
  readonly lines: readonly string[];
  readonly errno: number | undefined;
  /** Raw stderr text. */
  readonly traceback: string;

  constructor(traceback: string) {
    const p = parseTraceback(traceback);
    super('remote', p.type ? `${p.type}: ${p.message}`.trim() : traceback.trim().slice(-200) || 'Remote error');
    this.type = p.type;
    this.remoteMessage = p.message;
    this.frames = p.frames;
    this.lines = p.lines;
    this.errno = p.errno;
    this.traceback = traceback;
  }

  /** True for the exception raised when the user stops a running program. */
  get isInterrupt(): boolean {
    return this.type === 'KeyboardInterrupt';
  }
}

/** Classifies what a board printed instead of a raw-REPL banner. */
export function classifyNoRepl(text: string): NoReplReason {
  const t = text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  if (t.trim() === '') return 'silent';
  if (/waiting for download|\(DOWNLOAD/i.test(t)) return 'rom-download';
  if (/invalid header|no bootable app|flash read err|csum err|image length/i.test(t)) return 'empty-flash';
  if (/Guru Meditation|Backtrace:|abort\(\) was called|Rebooting\.\.\.|panic'ed|assert failed|brownout/i.test(t)) return 'crash-loop';
  if (/MicroPython|CircuitPython|>>>|Type "help\(\)"/.test(t)) return 'unresponsive';
  return 'other-firmware';
}
