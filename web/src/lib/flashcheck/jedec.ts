/**
 * Quick fake-flash check: parse the SPI flash JEDEC ID (command 0x9F, as returned by esptool's `readFlashId()`) and
 * compare the capacity it advertises with the size the board claims.
 *
 * `readFlashId()` returns a 24-bit value built from the SPI W0 register: byte0 = manufacturer, byte1 = memory
 * type, byte2 = capacity (esptool.py `flash_id` / esptool-js `flashId()` use the same layout).
 *
 * A matching ID is only "plausible": clones report the right ID with a smaller die. That is what the deep test
 * (deep.ts) is for.
 */

export interface Manufacturer {
  readonly name: string;
  /** The JEDEC id is shared or I could not confirm it against a primary source: show it as "probably". */
  readonly verify: boolean;
}

/** Manufacturer byte -> vendor. `verify: true` entries are marked VERIFY (not confirmed against a datasheet/JEP106). */
export const MANUFACTURERS: Readonly<Record<number, Manufacturer>> = {
  0xef: { name: 'Winbond', verify: false },
  0xc8: { name: 'GigaDevice', verify: false },
  0xc2: { name: 'Macronix', verify: false },
  0x1c: { name: 'EON', verify: false },
  0xa1: { name: 'Fudan Micro', verify: false },
  0x9d: { name: 'ISSI', verify: false },
  // VERIFY: 0x20 is also used by Micron/ST/Numonyx; XMC parts use it with memory types 0x40..0x70.
  0x20: { name: 'XMC (or Micron/ST)', verify: true },
  // VERIFY: Boya Microelectronics (BoHong) 0x68.
  0x68: { name: 'Boya', verify: true },
  // VERIFY: Zbit Semiconductor 0x5E.
  0x5e: { name: 'Zbit', verify: true },
  // VERIFY: Puya Semiconductor 0x85.
  0x85: { name: 'Puya', verify: true },
  // VERIFY: XTX Technology 0x0B.
  0x0b: { name: 'XTX', verify: true },
};

/**
 * Capacity byte -> bytes. Same table as esptool-js `DETECTED_FLASH_SIZES` (0x12..0x1c = 2^n bytes; 0x20..0x22
 * and 0x32..0x3a are the alternative encodings some vendors use).
 */
const KB = 1024;
const MB = 1024 * KB;
export const CAPACITY_BYTES: Readonly<Record<number, number>> = {
  0x12: 256 * KB,
  0x13: 512 * KB,
  0x14: 1 * MB,
  0x15: 2 * MB,
  0x16: 4 * MB,
  0x17: 8 * MB,
  0x18: 16 * MB,
  0x19: 32 * MB,
  0x1a: 64 * MB,
  0x1b: 128 * MB,
  0x1c: 256 * MB,
  0x20: 64 * MB,
  0x21: 128 * MB,
  0x22: 256 * MB,
  0x32: 256 * KB,
  0x33: 512 * KB,
  0x34: 1 * MB,
  0x35: 2 * MB,
  0x36: 4 * MB,
  0x37: 8 * MB,
  0x38: 16 * MB,
  0x39: 32 * MB,
  0x3a: 64 * MB,
};

export interface JedecInfo {
  /** The raw value returned by readFlashId(). */
  readonly raw: number;
  readonly manufacturerId: number;
  readonly memoryType: number;
  readonly capacityId: number;
  readonly manufacturer: string | undefined;
  /** The vendor name is unconfirmed (VERIFY) or ambiguous. */
  readonly manufacturerUncertain: boolean;
  /** Capacity advertised by the ID; undefined when the capacity byte is not in the table. */
  readonly capacityBytes: number | undefined;
  /** The chip did not answer (all zeros / all ones). */
  readonly noResponse: boolean;
}

export function parseJedec(raw: number): JedecInfo {
  const value = raw >>> 0;
  const manufacturerId = value & 0xff;
  const memoryType = (value >>> 8) & 0xff;
  const capacityId = (value >>> 16) & 0xff;
  const m = MANUFACTURERS[manufacturerId];
  return {
    raw: value & 0xffffff,
    manufacturerId,
    memoryType,
    capacityId,
    manufacturer: m?.name,
    manufacturerUncertain: m?.verify ?? true,
    capacityBytes: CAPACITY_BYTES[capacityId],
    noResponse: (value & 0xffffff) === 0 || (value & 0xffffff) === 0xffffff,
  };
}

export const formatJedec = (j: JedecInfo): string =>
  [j.manufacturerId, j.memoryType, j.capacityId].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

export type QuickVerdict =
  /** The ID advertises exactly the claimed size (plausible, not proof). */
  | 'consistent'
  /** The ID advertises LESS than the board claims: the claimed size is false. */
  | 'smaller'
  /** The ID advertises more than the board claims (harmless; the firmware just uses less). */
  | 'larger'
  /** The capacity byte is not a known encoding. */
  | 'unknown'
  /** The flash did not answer the ID command. */
  | 'no-response';

export interface QuickAssessment {
  readonly verdict: QuickVerdict;
  readonly jedec: JedecInfo;
  readonly claimedBytes: number;
  /** Things worth a warning, as i18n-friendly codes. */
  readonly flags: readonly ('unknown-manufacturer' | 'uncertain-manufacturer' | 'unusual-memory-type')[];
  /** The deep test is advisable (anything but a clean, known-vendor match... and even then it is the only proof). */
  readonly recommendDeepTest: boolean;
}

export function assessJedec(jedec: JedecInfo, claimedBytes: number): QuickAssessment {
  const flags: Array<QuickAssessment['flags'][number]> = [];
  if (jedec.manufacturer === undefined) flags.push('unknown-manufacturer');
  else if (jedec.manufacturerUncertain) flags.push('uncertain-manufacturer');
  // Real SPI NOR parts use memory types 0x30 (SPI), 0x40 (SPI/QPI) ... 0x70; 0x00/0xFF are never valid.
  if (jedec.memoryType === 0x00 || jedec.memoryType === 0xff) flags.push('unusual-memory-type');

  let verdict: QuickVerdict;
  if (jedec.noResponse) verdict = 'no-response';
  else if (jedec.capacityBytes === undefined) verdict = 'unknown';
  else if (jedec.capacityBytes === claimedBytes) verdict = 'consistent';
  else if (jedec.capacityBytes < claimedBytes) verdict = 'smaller';
  else verdict = 'larger';

  const recommendDeepTest = !((verdict === 'consistent' || verdict === 'larger') && flags.length === 0);
  return { verdict, jedec, claimedBytes, flags, recommendDeepTest };
}
