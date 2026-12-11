/**
 * "Modo demostración": a simulated board for trying FlashNode without hardware (and for tests). It detects a
 * chosen chip, "flashes" with believable progress (including failures and cancel), keeps what was written so a
 * backup reads it back, and streams a serial console. Everything is clearly a simulation: `info.simulated` is
 * true and the MAC is a locally administered address.
 *
 * Extension point for the MicroPython module: `setDeviceResponder(fn)` (or the `simulateRawExchange` option)
 * registers a fake device that answers bytes written to the raw channel, e.g. to emulate the raw REPL.
 */
import { fallbackBaud, ROM_BAUD } from '../baud';
import { targetFor } from '../chips';
import type { PlanPart } from '../image';
import { RawChannelImpl } from './rawChannel';
import type { BoardInfo } from '../device';
import type { DriverContext, LoaderApi, LoaderFlashHooks, RawChannel, SessionDriver, SessionInfo } from './types';
import { psramMBFromFeatures } from './info';

export type SimulatedFailure = 'none' | 'connect' | 'midway' | 'verify' | 'fast-baud';

/** Pushes bytes (or text) to whoever reads the simulated serial port. */
export type SimulatedReply = (bytes: Uint8Array | string) => void;

/**
 * A fake device on the other end of the raw channel. Return `true` when the input was handled; otherwise the
 * built-in console (echo + a tiny MicroPython-like prompt) answers.
 */
export type SimulatedResponder = (input: Uint8Array, reply: SimulatedReply) => boolean | void;

export interface SimulatedOptions {
  readonly chip?: string;
  readonly flashMB?: number;
  readonly psramMB?: number;
  readonly mac?: string;
  readonly failure?: SimulatedFailure;
  /** Simulated write throughput multiplier (default 1). Tests pass a big number. */
  readonly speed?: number;
  /** Replaceable for tests so nothing waits in real time. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly simulateRawExchange?: SimulatedResponder;
  /** Text printed when the raw channel opens (default: a MicroPython-style banner). */
  readonly banner?: string;
}

/**
 * Demo fixtures (NOT measured hardware data): a plausible flash / PSRAM size and feature list per chip so the
 * simulation can exercise the validation and the 3D stage.
 */
export const DEMO_CHIPS: Readonly<Record<string, { flashMB: number; psramMB?: number; features: string[]; native: boolean }>> = {
  ESP32: { flashMB: 4, features: ['Wi-Fi', 'BT', 'Dual Core'], native: false },
  'ESP32-S2': { flashMB: 4, psramMB: 2, features: ['Wi-Fi', 'Embedded PSRAM 2MB'], native: true },
  'ESP32-S3': { flashMB: 8, psramMB: 8, features: ['Wi-Fi', 'BLE', 'Embedded Flash 8MB', 'Embedded PSRAM 8MB'], native: true },
  'ESP32-C3': { flashMB: 4, features: ['Wi-Fi', 'BLE'], native: true },
  'ESP32-C6': { flashMB: 4, features: ['Wi-Fi 6', 'BLE', '802.15.4'], native: true },
};

export const DEMO_CHIP_NAMES = Object.keys(DEMO_CHIPS);

/** `esp32s3` / `ESP32-S3` / `s3` -> `ESP32-S3`; undefined when unknown. Used by `?demo=`. */
export function demoChipFromParam(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const norm = value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const withPrefix = norm.startsWith('esp32') ? norm : 'esp32' + norm;
  return DEMO_CHIP_NAMES.find((n) => n.toLowerCase().replace(/[^a-z0-9]/g, '') === withPrefix);
}

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();
let macCounter = 0;

export class SimulatedDriver implements SessionDriver {
  readonly kind = 'simulated' as const;
  readonly portLabel = 'Demo'; // same word in Spanish and English (the UI language can change at any time)
  private readonly opts: SimulatedOptions;
  private readonly chipName: string;
  private readonly flashBytes: number;
  private info: SessionInfo | undefined;
  private connectedBaud = 0;
  private lostListeners = new Set<() => void>();
  private channel: RawChannelImpl | undefined;
  private responder: SimulatedResponder | undefined;
  private lineBuffer = '';
  private written: { offset: number; data: Uint8Array }[] = [];
  private failedFast = false;
  /** What the next operations should do wrong (can be changed between operations). */
  failure: SimulatedFailure;

  constructor(options: SimulatedOptions = {}) {
    this.opts = options;
    this.chipName = options.chip && DEMO_CHIPS[options.chip] ? options.chip : 'ESP32';
    this.flashBytes = (options.flashMB ?? DEMO_CHIPS[this.chipName]!.flashMB) * 1024 * 1024;
    this.failure = options.failure ?? 'none';
    this.responder = options.simulateRawExchange;
  }

  /** Registers (or clears) the fake device that answers raw serial writes. */
  setDeviceResponder(responder: SimulatedResponder | undefined): void {
    this.responder = responder;
  }

  /** Pretends the USB cable was pulled. */
  simulateUnplug(): void {
    this.channel?.close(true);
    this.channel = undefined;
    for (const fn of [...this.lostListeners]) fn();
  }

  get writtenRegions(): readonly { offset: number; data: Uint8Array }[] {
    return this.written;
  }

  private sleep(ms: number): Promise<void> {
    return this.opts.sleep ? this.opts.sleep(ms) : new Promise((r) => setTimeout(r, ms));
  }

  private buildInfo(): SessionInfo {
    const demo = DEMO_CHIPS[this.chipName]!;
    const psram = this.opts.psramMB ?? demo.psramMB;
    const features = demo.features.filter((f) => !/PSRAM/.test(f));
    if (psram) features.push(`Embedded PSRAM ${psram}MB`);
    const bytes = this.flashBytes;
    macCounter = (macCounter + 1) % 256;
    const board: BoardInfo = {
      chipName: this.chipName,
      description: `${this.chipName} (demo)`,
      revision: 1,
      features,
      mac: this.opts.mac ?? `02:F1:A5:00:00:${macCounter.toString(16).toUpperCase().padStart(2, '0')}`,
      crystalMHz: 40,
      flashBytes: bytes,
      secureDownload: false,
      usb: demo.native
        ? { vendorId: 0x303a, productId: 0x1001, bridge: 'Espressif native USB' }
        : { vendorId: 0x10c4, productId: 0xea60, bridge: 'Silicon Labs CP210x' },
      target: targetFor(this.chipName, bytes),
    };
    return { ...board, psramMB: psramMBFromFeatures(features), simulated: true };
  }

  async detect(baud: number, ctx: DriverContext): Promise<SessionInfo> {
    await this.leaveRaw();
    ctx.log.info('--- connecting (simulated board) ---');
    await this.sleep(400);
    if (this.failure === 'connect') {
      this.connectedBaud = 0;
      throw new Error('Failed to connect with the device (simulated: no response from the bootloader)');
    }
    this.info ??= this.buildInfo();
    this.connectedBaud = baud;
    return this.info;
  }

  async enterLoader(baud: number, ctx: DriverContext): Promise<LoaderApi> {
    await this.leaveRaw();
    if (!this.info || this.connectedBaud === 0) await this.detect(baud, ctx);
    else if (this.connectedBaud !== baud) {
      await this.sleep(150);
      this.connectedBaud = baud;
    }
    const self = this;
    return {
      info: this.info!,
      get baud() {
        return self.connectedBaud;
      },
      get esp(): unknown {
        throw new Error('The simulated board has no esptool-js loader');
      },
      flash: (parts, options, hooks) => this.flash(parts, options, hooks),
      readFlash: (offset, length, onFraction) => this.readFlash(offset, length, onFraction),
      readFlashId: async () => 0xef | (0x40 << 8) | (Math.round(Math.log2(this.flashBytes)) << 16), // Winbond-style JEDEC id as esptool reports it: manufacturer in the low byte, capacity in bits 16-23
      hardReset: async () => undefined,
    };
  }

  /** Simulated write speed in bytes/s (compressed throughput is roughly 3x the raw baud / 10). */
  private rate(baud: number): number {
    return Math.max(1, (baud / 10) * 3 * (this.opts.speed ?? 1));
  }

  private async flash(parts: readonly PlanPart[], options: { eraseAll: boolean; baud: number }, hooks: LoaderFlashHooks): Promise<void> {
    let baud = options.baud;
    for (;;) {
      try {
        await this.flashOnce(parts, options.eraseAll, baud, hooks);
        return;
      } catch (e) {
        const retry = fallbackBaud(baud, e);
        if (retry === undefined) throw e;
        this.connectedBaud = retry;
        baud = retry;
        this.failedFast = true;
        hooks.onPhase('connect');
        await this.sleep(300);
      }
    }
  }

  private async flashOnce(parts: readonly PlanPart[], eraseAll: boolean, baud: number, hooks: LoaderFlashHooks): Promise<void> {
    const TICK_MS = 60;
    const perTick = Math.max(1, (this.rate(baud) * TICK_MS) / 1000);
    if (eraseAll) {
      hooks.onPhase('erase');
      for (let i = 0; i < 8; i++) await this.sleep(TICK_MS * 3);
      this.written = [];
    }
    hooks.onPhase('write');
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index]!;
      let done = 0;
      hooks.onProgress(index, 0);
      while (done < part.data.length) {
        await this.sleep(TICK_MS);
        done = Math.min(part.data.length, done + perTick);
        const fraction = part.data.length === 0 ? 1 : done / part.data.length;
        const overall = (index + fraction) / parts.length;
        if (this.failure === 'midway' && overall >= 0.55) throw new Error('A fatal error occurred: The chip stopped responding (simulated)');
        if (this.failure === 'fast-baud' && baud > ROM_BAUD && !this.failedFast && overall >= 0.4) {
          throw new Error('Timeout waiting for packet header (simulated at high speed)');
        }
        hooks.onProgress(index, fraction);
      }
    }
    hooks.onPhase('reset');
    await this.sleep(TICK_MS * 4);
    if (this.failure === 'verify') throw new Error('MD5 of file does not match data in flash! (simulated)');
    for (const part of parts) {
      this.written = this.written.filter((w) => w.offset + w.data.length <= part.offset || w.offset >= part.offset + part.data.length);
      this.written.push({ offset: part.offset, data: part.data.slice() });
    }
    this.failedFast = false;
  }

  private async readFlash(offset: number, length: number, onFraction: (fraction: number) => void): Promise<Uint8Array> {
    const out = new Uint8Array(length).fill(0xff);
    const steps = 20;
    for (let i = 1; i <= steps; i++) {
      await this.sleep(60);
      onFraction(i / steps);
    }
    for (const w of this.written) {
      const start = Math.max(offset, w.offset);
      const end = Math.min(offset + length, w.offset + w.data.length);
      if (end > start) out.set(w.data.subarray(start - w.offset, end - w.offset), start - offset);
    }
    return out;
  }

  /* ------------------------------------------------------------------ raw */

  async enterRaw(baud: number, ctx: DriverContext): Promise<RawChannel> {
    await this.leaveRaw();
    this.connectedBaud = 0; // the loader link is gone while the port is used as plain serial
    const channel: RawChannelImpl = new RawChannelImpl({
      baud,
      signal: ctx.signal,
      write: async (data) => this.deviceReceives(data),
      setSignals: async () => undefined,
      hardReset: async () => {
        this.lineBuffer = '';
        this.reply(this.banner());
      },
    });
    this.channel = channel;
    this.lineBuffer = '';
    setTimeout(() => {
      if (this.channel === channel) this.reply(this.banner());
    }, 60);
    return channel;
  }

  async leaveRaw(): Promise<void> {
    this.channel?.close(false);
    this.channel = undefined;
  }

  async release(): Promise<void> {
    await this.leaveRaw();
    this.connectedBaud = 0;
  }

  onLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }

  private banner(): string {
    return this.opts.banner ?? `\r\nMicroPython (demo) on ${this.chipName}\r\nType "help()" for more information.\r\n>>> `;
  }

  private reply: SimulatedReply = (bytes) => {
    this.channel?.push(typeof bytes === 'string' ? ENCODER.encode(bytes) : bytes);
  };

  private deviceReceives(data: Uint8Array): void {
    if (this.responder?.(data, this.reply) === true) return;
    // Built-in console: local echo, a few Ctrl codes and a tiny interpreter.
    for (const byte of data) {
      if (byte === 0x03) {
        this.lineBuffer = '';
        this.reply('\r\nKeyboardInterrupt\r\n>>> ');
      } else if (byte === 0x04) {
        this.lineBuffer = '';
        this.reply('\r\nMPY: soft reboot\r\n' + this.banner().replace(/^\r\n/, ''));
      } else if (byte === 0x0d || byte === 0x0a) {
        const line = this.lineBuffer.trim();
        this.lineBuffer = '';
        this.reply('\r\n' + evalSimulatedLine(line) + '>>> ');
      } else if (byte === 0x7f || byte === 0x08) {
        if (this.lineBuffer.length > 0) {
          this.lineBuffer = this.lineBuffer.slice(0, -1);
          this.reply('\b \b');
        }
      } else if (byte >= 0x20) {
        const ch = DECODER.decode(new Uint8Array([byte]));
        this.lineBuffer += ch;
        this.reply(ch);
      }
    }
  }
}

/** Modules a generic MicroPython build for the ESP32 family ships with; importing anything else fails like on a board. */
const DEMO_MODULES = new Set([
  'machine', 'time', 'utime', 'network', 'os', 'uos', 'sys', 'gc', 'esp', 'esp32', 'json', 'ujson', 'math', 'random',
  'struct', 'binascii', 'ubinascii', 'socket', 'usocket', 'select', 'bluetooth', 'neopixel', 'dht', 'onewire', 'ds18x20',
  'framebuf', 'asyncio', 'uasyncio', 're', 'io', 'collections', 'hashlib', 'ntptime', 'webrepl', 'micropython', 'array',
  'errno', 'heapq', 'cryptolib', 'deflate', 'requests', 'mip', 'espnow', 'platform', 'ssl', 'tls', 'vfs',
]);

function traceback(error: string): string {
  return `Traceback (most recent call last):\r\n  File "<stdin>", line 1, in <module>\r\n${error}\r\n`;
}

/** Python's repr of a float result (`4/2` prints `2.0`, `7/2` prints `3.5`). */
function pyFloat(n: number): string {
  if (!Number.isFinite(n)) return n > 0 ? 'inf' : n < 0 ? '-inf' : 'nan';
  return Number.isInteger(n) ? `${n}.0` : String(Number(n.toPrecision(12)));
}

/**
 * A deliberately tiny "interpreter" for the demo console: print('x'), integer arithmetic and division, imports
 * (unknown modules raise ImportError, as on a real board), `raise Error('msg')`, help(). Nothing is evaluated.
 */
export function evalSimulatedLine(line: string): string {
  if (line === '') return '';
  const print = /^print\(\s*(['"])(.*)\1\s*\)$/.exec(line);
  if (print) return `${print[2]}\r\n`;
  const arith = /^(-?\d+)\s*(\/\/|[+\-*/%])\s*(-?\d+)$/.exec(line);
  if (arith) {
    const a = parseInt(arith[1]!, 10);
    const b = parseInt(arith[3]!, 10);
    const op = arith[2]!;
    if ((op === '/' || op === '//' || op === '%') && b === 0) {
      return traceback('ZeroDivisionError: divide by zero');
    }
    if (op === '/') return `${pyFloat(a / b)}\r\n`;
    if (op === '//') return `${Math.floor(a / b)}\r\n`;
    if (op === '%') return `${((a % b) + b) % b}\r\n`;
    const result = op === '+' ? a + b : op === '-' ? a - b : a * b;
    return `${result}\r\n`;
  }
  const imp = /^(?:import\s+([A-Za-z_][\w.]*)(?:\s+as\s+[A-Za-z_]\w*)?|from\s+([A-Za-z_][\w.]*)\s+import\s+[\w\s,*]+)$/.exec(line);
  if (imp) {
    const top = (imp[1] ?? imp[2] ?? '').split('.')[0]!;
    return DEMO_MODULES.has(top) ? '' : traceback(`ImportError: no module named '${top}'`);
  }
  const raise = /^raise\s+([A-Za-z_]\w*)(?:\(\s*(?:(['"])(.*)\2|(-?\d+))?\s*\))?$/.exec(line);
  if (raise) {
    const msg = raise[3] ?? raise[4];
    return traceback(msg !== undefined && msg !== '' ? `${raise[1]}: ${msg}` : raise[1]!);
  }
  if (line === 'help()') return 'Simulated console: try print("hola"), 2+2, 1/0 or import ssd1306.\r\n';
  const name = /^[A-Za-z_]\w*$/.exec(line);
  if (name) return traceback(`NameError: name '${line}' isn't defined`);
  return 'SyntaxError: invalid syntax\r\n';
}
