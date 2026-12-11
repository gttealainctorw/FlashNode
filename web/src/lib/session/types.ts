/**
 * Types shared by the session layer. Nothing in here touches hardware or the DOM: drivers
 * (`WebSerialDriver`, `SimulatedDriver`) implement `SessionDriver`, `Session` orchestrates them.
 */
import type { ByteChannel } from '../contracts';
import type { BoardInfo } from '../device';
import type { PlanPart } from '../image';
import type { LogLine, Logger } from '../log';

/** Same vocabulary as the 3D stage (`StagePhase` in `three/stage.ts`). */
export type SessionPhase = 'idle' | 'connecting' | 'detected' | 'flashing' | 'verifying' | 'done' | 'error';

export type SessionStatus = 'connecting' | 'connected' | 'error' | 'lost' | 'closed';

/** What a task needs from the port. A loader task talks to the ROM / stub bootloader through esptool-js. */
export type LockKind = 'loader' | 'raw';

export interface BusyInfo {
  /** Who holds the board, e.g. `flash`, `monitor`, `repl`, `backup`. Shown to the user. */
  readonly owner: string;
  readonly kind: LockKind;
  /** `Date.now()` when the lock was taken. */
  readonly since: number;
  /** True when a newer request may politely ask the holder to stop (the monitor does). */
  readonly preemptible: boolean;
}

export type FlashStep = 'connect' | 'backup' | 'erase' | 'write' | 'verify' | 'reset';

export interface FlashProgress {
  readonly step: FlashStep;
  /** Overall progress of the write step, 0..1 (0 while connecting / erasing). */
  readonly fraction: number;
  readonly bytes: number;
  readonly totalBytes: number;
  readonly bytesPerSec: number;
  /** Seconds left, `undefined` until there is enough data for an estimate. */
  readonly etaSec: number | undefined;
  /** Index of the part being written (write step). */
  readonly partIndex?: number;
}

/** Everything known about the board; `BoardInfo` plus what the UI and the 3D stage need. */
export interface SessionInfo extends BoardInfo {
  /** PSRAM in MB when the chip reports it (`Embedded PSRAM 8MB`), otherwise unknown. */
  readonly psramMB: number | undefined;
  /** True for the "Modo demostración" simulated board. */
  readonly simulated: boolean;
}

export type SessionEvent =
  | { readonly type: 'status'; readonly status: SessionStatus }
  | { readonly type: 'phase'; readonly phase: SessionPhase }
  | { readonly type: 'progress'; readonly progress: FlashProgress | undefined }
  | { readonly type: 'log'; readonly line: LogLine }
  | { readonly type: 'busy'; readonly busy: BusyInfo | undefined }
  | { readonly type: 'info'; readonly info: SessionInfo | undefined }
  | { readonly type: 'lost' };

export type SessionListener = (event: SessionEvent) => void;

export interface FlashRunOptions {
  readonly eraseAll: boolean;
  readonly baud: number;
  /** Read the whole flash and hand it to `onBackup` before anything is erased or written. */
  readonly backup?: boolean;
  readonly onBackup?: (data: Uint8Array, info: SessionInfo) => void | Promise<void>;
}

export interface FlashResult {
  readonly ok: boolean;
  readonly cancelled: boolean;
  /** Speed the write actually ran at (can differ from the requested one after a fallback). */
  readonly baud: number;
  readonly durationMs: number;
  readonly error?: unknown;
  readonly backupBytes?: number;
}

/* ------------------------------------------------------------------ drivers */

export interface DriverContext {
  readonly log: Logger;
  /** Aborted when the current task is cancelled or the board is lost. */
  readonly signal: AbortSignal;
}

export interface LoaderFlashHooks {
  onPhase(phase: 'connect' | 'erase' | 'write' | 'reset'): void;
  /** `index` follows the order of `parts`; `fraction` is 0..1 for that part. Throwing aborts the write. */
  onProgress(index: number, fraction: number): void;
}

/**
 * Bootloader-level access (esptool-js). Handed to `session.withLoader(fn)`. The simulated driver implements the
 * same contract; `esp` is only available on real hardware.
 */
export interface LoaderApi {
  readonly info: SessionInfo;
  /** Speed of the current loader connection (115200 after an automatic fallback). */
  readonly baud: number;
  flash(parts: readonly PlanPart[], options: { eraseAll: boolean; baud: number }, hooks: LoaderFlashHooks): Promise<void>;
  /** Throw from `onFraction` to abort the read. */
  readFlash(offset: number, length: number, onFraction: (fraction: number) => void): Promise<Uint8Array>;
  readFlashId(): Promise<number>;
  hardReset(): Promise<void>;
  /** The esptool-js `ESPLoader` (real boards only). Typed as `unknown`; cast it in the module that needs it. */
  readonly esp: unknown;
}

export interface RawSignals {
  dataTerminalReady?: boolean;
  requestToSend?: boolean;
}

/**
 * Plain serial access (monitor, MicroPython REPL). Implements the shared `ByteChannel` contract
 * (`lib/contracts.ts`) and adds a push API for the serial monitor.
 */
export interface RawChannel extends ByteChannel {
  readonly baud: number;
  /** Accepts text too (encoded as UTF-8), for convenience. */
  write(data: Uint8Array | string): Promise<void>;
  /** Subscribe to incoming bytes (push). Returns an unsubscribe function. */
  onData(listener: (chunk: Uint8Array) => void): () => void;
  setSignals(signals: RawSignals): Promise<void>;
  /** Resolves when the port closed or the board went away (`lost` = unexpected). */
  readonly closed: Promise<{ lost: boolean }>;
}

export interface SessionDriver {
  readonly kind: 'webserial' | 'simulated';
  /** Short human label of the port, e.g. `USB 303A:1001` or `Simulada`. */
  readonly portLabel: string;
  /** Resets the board into its bootloader and reads its details. Frees the raw port first. */
  detect(baud: number, ctx: DriverContext): Promise<SessionInfo>;
  /** Makes sure the loader is connected (reconnecting at `baud` if needed) and returns the loader API. */
  enterLoader(baud: number, ctx: DriverContext): Promise<LoaderApi>;
  /** Releases the loader and opens the port for plain serial access. */
  enterRaw(baud: number, ctx: DriverContext): Promise<RawChannel>;
  /** Closes the raw port. */
  leaveRaw(): Promise<void>;
  /** Frees everything: loader transport and port. */
  release(): Promise<void>;
  /** Called once if the board disappears (USB unplugged). Returns an unsubscribe function. */
  onLost(listener: () => void): () => void;
}

export type { PlanPart };
