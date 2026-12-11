/**
 * Deep fake-flash test, as a PURE planner over an abstract `FlashIO`.
 *
 * Idea: counterfeit chips advertise (or the board claims) a size larger than the die. Addresses above the real
 * size wrap around (the chip ignores the upper address lines), so a write at the end of the claimed size
 * physically lands in a "mirror" at `real - SECTOR`.
 *
 *  1. Back up the LAST sector of the claimed size (A0 = claimed - 4 KiB) and read it twice (must be stable).
 *  2. Erase it and write a unique random pattern P; read it back (must equal P, else the chip is unreliable).
 *  3. For each candidate size R = claimed/2, claimed/4, ... >= 1 MiB read the sector at `R - 4 KiB`. If it holds P
 *     the chip repeats every R bytes. Candidates >= the real size all hit, so the smallest hit is the real size.
 *  4. ALWAYS restore the original sector (also on errors and cancellation) and verify the restore.
 *
 * The adapter for esptool-js lives in esptool.ts. Sizes above 16 MiB are refused: the ROM loader uses 24-bit SPI
 * addresses there (VERIFY for 32 MiB+ parts with 4-byte addressing).
 */

export interface FlashIO {
  read(addr: number, length: number): Promise<Uint8Array>;
  /** Programs `data` at `addr`; the sector must have been erased before. */
  write(addr: number, data: Uint8Array): Promise<void>;
  /** Erases the 4 KiB sector starting at `addr` (sector aligned). */
  eraseSector(addr: number): Promise<void>;
}

export const SECTOR = 4096;
export const MIN_MIRROR = 1024 * 1024;
export const MAX_CLAIMED = 16 * 1024 * 1024;

export type DeepVerdict =
  /** The pattern did not show up in any mirror: the claimed size is real. */
  | 'genuine'
  /** The memory repeats: the real size is `realBytes` (a lower bound if `atMost`). */
  | 'smaller'
  /** Readback of the pattern failed or was inconsistent: the chip cannot be trusted. */
  | 'unreliable';

export type UnreliableReason = 'backup-unstable' | 'readback-mismatch' | 'inconsistent-mirrors';

export interface DeepTestResult {
  readonly verdict: DeepVerdict;
  /** For 'smaller': the real capacity in bytes (the smallest size at which the memory repeats). */
  readonly realBytes: number | undefined;
  /** 'smaller' with realBytes equal to the smallest mirror tested: the real chip may be even smaller. */
  readonly atMost: boolean;
  readonly reason: UnreliableReason | undefined;
  /** Address of the sector that was written (claimed - 4 KiB). */
  readonly testedAddress: number;
  /** Mirror sizes that contained the pattern. */
  readonly hits: readonly number[];
  /** Mirror sizes that were checked. */
  readonly mirrorsChecked: readonly number[];
  /** The original sector content was written back and verified. */
  readonly restored: boolean;
}

export type FlashCheckErrorCode = 'unsupported-size' | 'io-failed' | 'cancelled' | 'stub-required';

export class FlashCheckError extends Error {
  override name = 'FlashCheckError';
  readonly code: FlashCheckErrorCode;
  /** Whether the original sector is known to be back in place (true when nothing was modified yet). */
  readonly restored: boolean;
  constructor(code: FlashCheckErrorCode, message: string, options: { restored?: boolean; cause?: unknown } = {}) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.code = code;
    this.restored = options.restored ?? true;
  }
}

export type DeepStep =
  | { readonly step: 'backup' }
  | { readonly step: 'write-pattern'; readonly address: number }
  | { readonly step: 'check-mirror'; readonly size: number; readonly address: number }
  | { readonly step: 'restore' };

export interface DeepTestOptions {
  io: FlashIO;
  /** Size the board claims, in bytes (power of two, 1 MiB..16 MiB). */
  claimedBytes: number;
  /** Random bytes source (defaults to crypto.getRandomValues). Injectable for deterministic tests. */
  random?: (length: number) => Uint8Array;
  signal?: AbortSignal;
  onStep?: (step: DeepStep) => void;
  /** Called with the backed-up sector before anything is written (e.g. to keep a copy in memory/IndexedDB). */
  onBackup?: (address: number, data: Uint8Array) => void | Promise<void>;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

function defaultRandom(length: number): Uint8Array {
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

/** A pattern that cannot be confused with erased/blank/previous content. */
function makePattern(random: (n: number) => Uint8Array, avoid: Uint8Array): Uint8Array {
  for (let attempt = 0; attempt < 8; attempt++) {
    const p = random(SECTOR);
    if (p.length !== SECTOR) throw new RangeError('random() must return the requested length');
    const distinct = new Set(p).size;
    if (distinct > 64 && !same(p, avoid)) return p;
  }
  throw new FlashCheckError('io-failed', 'Could not produce a usable test pattern');
}

/** Mirror sizes to check for a claimed size: claimed/2, claimed/4, ... down to MIN_MIRROR. */
export function mirrorSizes(claimedBytes: number): number[] {
  const out: number[] = [];
  for (let s = claimedBytes / 2; s >= MIN_MIRROR; s /= 2) out.push(s);
  return out;
}

export function isSupportedClaim(bytes: number): boolean {
  return Number.isInteger(bytes) && bytes >= MIN_MIRROR && bytes <= MAX_CLAIMED && (bytes & (bytes - 1)) === 0;
}

export async function runDeepFlashTest(options: DeepTestOptions): Promise<DeepTestResult> {
  const { io, claimedBytes, signal } = options;
  const random = options.random ?? defaultRandom;
  if (!isSupportedClaim(claimedBytes)) {
    throw new FlashCheckError('unsupported-size', `The deep test supports 1 MiB..16 MiB powers of two (got ${claimedBytes})`);
  }
  const address = claimedBytes - SECTOR;
  const cancelled = (): void => {
    if (signal?.aborted) throw new FlashCheckError('cancelled', 'Cancelled', { restored: true });
  };

  // ---- 1. backup (nothing is modified until it is stable) -------------------------------------------------------
  options.onStep?.({ step: 'backup' });
  cancelled();
  let backup: Uint8Array;
  try {
    backup = await io.read(address, SECTOR);
    const again = await io.read(address, SECTOR);
    if (backup.length !== SECTOR || !same(backup, again)) {
      return result('unreliable', { reason: 'backup-unstable', address, hits: [], checked: [], restored: true });
    }
    await options.onBackup?.(address, backup.slice());
  } catch (e) {
    throw new FlashCheckError('io-failed', 'Could not read the flash', { restored: true, cause: e });
  }

  // ---- 2..3. write pattern and look for mirrors ------------------------------------------------------------------
  let outcome: DeepTestResult | undefined;
  let failure: unknown;
  let touched = false;
  try {
    const pattern = makePattern(random, backup);
    cancelled();
    options.onStep?.({ step: 'write-pattern', address });
    touched = true;
    await io.eraseSector(address);
    await io.write(address, pattern);
    const readback = await io.read(address, SECTOR);
    if (!same(readback, pattern)) {
      outcome = result('unreliable', { reason: 'readback-mismatch', address, hits: [], checked: [], restored: false });
    } else {
      const checked = mirrorSizes(claimedBytes);
      const hits: number[] = [];
      for (const size of checked) {
        cancelled();
        const at = size - SECTOR;
        options.onStep?.({ step: 'check-mirror', size, address: at });
        if (same(await io.read(at, SECTOR), pattern)) hits.push(size);
      }
      if (hits.length === 0) {
        outcome = result('genuine', { address, hits, checked, restored: false });
      } else {
        // Every candidate >= the real size must hit, i.e. the hits are a prefix of the (descending) list.
        const contiguous = hits.every((h, i) => h === checked[i]);
        const smallest = hits[hits.length - 1] as number;
        outcome = contiguous
          ? result('smaller', { address, hits, checked, realBytes: smallest, atMost: smallest === (checked[checked.length - 1] as number), restored: false })
          : result('unreliable', { reason: 'inconsistent-mirrors', address, hits, checked, restored: false });
      }
    }
  } catch (e) {
    failure = e;
  } finally {
    // ---- 4. restore, no matter what -----------------------------------------------------------------------------
    let restored = !touched;
    if (touched) {
      options.onStep?.({ step: 'restore' });
      for (let attempt = 0; attempt < 3 && !restored; attempt++) {
        try {
          await io.eraseSector(address);
          await io.write(address, backup);
          restored = same(await io.read(address, SECTOR), backup);
        } catch {
          restored = false;
        }
      }
    }
    if (failure !== undefined) {
      const code = failure instanceof FlashCheckError && failure.code === 'cancelled' ? 'cancelled' : 'io-failed';
      // eslint-disable-next-line no-unsafe-finally
      throw new FlashCheckError(code, code === 'cancelled' ? 'Cancelled' : 'The flash test failed', { restored, cause: failure });
    }
    if (outcome) outcome = { ...outcome, restored };
  }
  return outcome as DeepTestResult;
}

function result(
  verdict: DeepVerdict,
  o: {
    address: number;
    hits: readonly number[];
    checked: readonly number[];
    restored: boolean;
    reason?: UnreliableReason;
    realBytes?: number;
    atMost?: boolean;
  },
): DeepTestResult {
  return {
    verdict,
    realBytes: o.realBytes,
    atMost: o.atMost ?? false,
    reason: o.reason,
    testedAddress: o.address,
    hits: o.hits,
    mirrorsChecked: o.checked,
    restored: o.restored,
  };
}
