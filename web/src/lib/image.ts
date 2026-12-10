/**
 * Pure validation of firmware images before anything is written to a board.
 *
 * ESP image layout (first 24 bytes):
 *   0       magic 0xE9
 *   1       segment count
 *   2       flash mode      3  flash size / frequency
 *   4..7    entry point
 *   8..23   extended header: 8 wp_pin, 9..11 spi drive, 12..13 chip id (u16 LE),
 *           14 min chip rev, 15..22 revisions + reserved, 23 append_digest
 * followed by `segments` x { u32 load address, u32 length, data }, padding up to a 16-byte boundary
 * (the last byte of which is the checksum) and an optional 32-byte SHA-256 digest.
 */
import { chipNameById, type ChipTarget } from './chips';
import { FLASH_SECTOR } from './offsets';

export const ESP_IMAGE_MAGIC = 0xe9;
export const MAX_SEGMENTS = 16;
export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
export const PARTITION_TABLE_OFFSET = 0x8000;
export const APP_OFFSET = 0x10000;

export interface PlanPart {
  readonly name: string;
  readonly offset: number;
  readonly data: Uint8Array;
}

export type Severity = 'error' | 'warning' | 'info';

export const ISSUE_CODES = [
  'no_parts',
  'empty',
  'too_large',
  'unaligned',
  'exceeds_flash',
  'flash_unknown',
  'overlap',
  'boot_image_missing',
  'image_truncated',
  'bad_segments',
  'bad_flash_mode',
  'chip_mismatch',
  'chip_id_unknown',
  'chip_unchecked',
  'prefix_not_blank',
  'no_boot_image',
  'partition_table',
  'raw_data',
] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];

export interface Issue {
  readonly severity: Severity;
  readonly code: IssueCode;
  readonly params?: Readonly<Record<string, string | number>>;
}

export type PartKind = 'merged' | 'bootloader' | 'app' | 'partition-table' | 'data';

export interface PartReport {
  readonly name: string;
  readonly offset: number;
  readonly size: number;
  readonly kind: PartKind;
  readonly issues: Issue[];
  readonly ok: boolean;
}

export interface PlanReport {
  readonly parts: PartReport[];
  readonly issues: Issue[];
  readonly ok: boolean;
}

const u16 = (d: Uint8Array, i: number): number => (d[i] ?? 0) | ((d[i + 1] ?? 0) << 8);
const u32 = (d: Uint8Array, i: number): number =>
  ((d[i] ?? 0) | ((d[i + 1] ?? 0) << 8) | ((d[i + 2] ?? 0) << 16) | ((d[i + 3] ?? 0) << 24)) >>> 0;

function isAllFF(d: Uint8Array, from: number, to: number): boolean {
  for (let i = from; i < to; i++) if (d[i] !== 0xff) return false;
  return true;
}

const issue = (severity: Severity, code: IssueCode, params?: Record<string, string | number>): Issue =>
  params ? { severity, code, params } : { severity, code };

/** Validates the image header found at `p` inside `data`. */
function checkImageHeader(data: Uint8Array, p: number, target: ChipTarget, out: Issue[]): void {
  const isEsp8266 = target.name === 'ESP8266';
  const headerLen = isEsp8266 ? 8 : 24;
  if (p + headerLen > data.length) {
    out.push(issue('error', 'image_truncated'));
    return;
  }
  const segments = data[p + 1] ?? 0;
  if (segments < 1 || segments > MAX_SEGMENTS) {
    out.push(issue('error', 'bad_segments', { count: segments }));
    return;
  }
  if ((data[p + 2] ?? 0) > 3) out.push(issue('warning', 'bad_flash_mode', { mode: data[p + 2] ?? 0 }));

  if (!isEsp8266) {
    const imageId = u16(data, p + 12);
    if (target.imageChipId === undefined) {
      out.push(issue('warning', 'chip_unchecked'));
    } else if (imageId !== target.imageChipId) {
      const imageName = chipNameById(imageId);
      if (imageName) out.push(issue('error', 'chip_mismatch', { image: imageName, device: target.name }));
      else out.push(issue('error', 'chip_id_unknown', { id: imageId, device: target.name }));
    }
  }

  // Walk the segment table: catches truncated downloads and garbage segment lengths.
  let cursor = p + headerLen;
  for (let s = 0; s < segments; s++) {
    if (cursor + 8 > data.length) {
      out.push(issue('error', 'image_truncated'));
      return;
    }
    const length = u32(data, cursor + 4);
    cursor += 8;
    if (length > data.length - cursor) {
      out.push(issue('error', 'image_truncated'));
      return;
    }
    cursor += length;
  }
  // Checksum byte ends on a 16-byte boundary (relative to the image start).
  const relative = cursor - p;
  let end = p + Math.ceil((relative + 1) / 16) * 16;
  if (!isEsp8266 && data[p + 23] === 1) end += 32; // appended SHA-256 digest
  if (end > data.length) out.push(issue('error', 'image_truncated'));
}

/** Inspects a single part against the connected chip. Never throws. */
export function inspectPart(part: PlanPart, target: ChipTarget): PartReport {
  const { data, offset } = part;
  const issues: Issue[] = [];
  let kind: PartKind = 'data';

  if (data.length === 0) {
    issues.push(issue('error', 'empty'));
  } else {
    if (data.length > MAX_IMAGE_BYTES) issues.push(issue('error', 'too_large', { max: MAX_IMAGE_BYTES }));
    if (offset % FLASH_SECTOR !== 0) issues.push(issue('error', 'unaligned', { offset }));
    if (target.flashBytes !== undefined && offset + data.length > target.flashBytes) {
      issues.push(issue('error', 'exceeds_flash', { end: offset + data.length, flash: target.flashBytes }));
    }

    const boot = target.bootloaderOffset;
    const coversBoot = offset <= boot && boot < offset + data.length;
    if (coversBoot) {
      const p = boot - offset;
      if (data[p] !== ESP_IMAGE_MAGIC) {
        issues.push(issue('error', 'boot_image_missing', { address: boot }));
      } else {
        const ptIndex = PARTITION_TABLE_OFFSET - offset;
        const hasTable = ptIndex + 2 <= data.length && data[ptIndex] === 0xaa && data[ptIndex + 1] === 0x50;
        kind = hasTable ? 'merged' : 'bootloader';
        if (p > 0 && !isAllFF(data, 0, p)) issues.push(issue('warning', 'prefix_not_blank', { bytes: p }));
        checkImageHeader(data, p, target, issues);
      }
    } else if (data[0] === ESP_IMAGE_MAGIC) {
      kind = 'app';
      checkImageHeader(data, 0, target, issues);
    } else if (data[0] === 0xaa && data[1] === 0x50) {
      kind = 'partition-table';
      issues.push(issue('info', 'partition_table'));
    } else {
      issues.push(issue('info', 'raw_data'));
    }
  }
  return { name: part.name, offset, size: data.length, kind, issues, ok: !issues.some((i) => i.severity === 'error') };
}

/** Validates a whole flashing plan: every part, plus overlaps and global sanity. */
export function validatePlan(parts: readonly PlanPart[], target: ChipTarget): PlanReport {
  const issues: Issue[] = [];
  if (parts.length === 0) issues.push(issue('error', 'no_parts'));
  if (target.flashBytes === undefined) issues.push(issue('warning', 'flash_unknown'));

  const reports = parts.map((p) => inspectPart(p, target));

  const sorted = parts
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.data.length > 0)
    .sort((a, b) => a.p.offset - b.p.offset || a.i - b.i);
  for (let k = 1; k < sorted.length; k++) {
    const prev = sorted[k - 1]!.p;
    const cur = sorted[k]!.p;
    if (prev.offset + prev.data.length > cur.offset) {
      issues.push(issue('error', 'overlap', { a: prev.name, b: cur.name }));
    }
  }

  if (parts.length > 0 && !reports.some((r) => r.kind === 'merged' || r.kind === 'bootloader')) {
    issues.push(issue('warning', 'no_boot_image', { address: target.bootloaderOffset }));
  }

  const ok = !issues.some((i) => i.severity === 'error') && reports.every((r) => r.ok);
  return { parts: reports, issues, ok };
}

/** Suggests where a single `.bin` should be written, from its content; undefined when unclear. */
export function suggestOffset(data: Uint8Array, target: ChipTarget): number | undefined {
  const boot = target.bootloaderOffset;
  if (data.length < 8) return undefined;
  // Padded merged image: blank until the bootloader header (classic ESP32 / S2).
  if (boot > 0 && data.length > boot && data[boot] === ESP_IMAGE_MAGIC && isAllFF(data, 0, boot)) return 0;
  if (data[0] === 0xaa && data[1] === 0x50) return PARTITION_TABLE_OFFSET;
  if (data[0] === ESP_IMAGE_MAGIC) {
    const ptIndex = PARTITION_TABLE_OFFSET - boot;
    if (ptIndex + 2 <= data.length && data[ptIndex] === 0xaa && data[ptIndex + 1] === 0x50) return boot;
    // ESP-IDF application images start their first segment with esp_app_desc_t (magic 0xABCD5432).
    const hasAppDesc = data[32] === 0x32 && data[33] === 0x54 && data[34] === 0xcd && data[35] === 0xab;
    if (hasAppDesc) return APP_OFFSET;
    return data.length < PARTITION_TABLE_OFFSET - boot ? boot : APP_OFFSET;
  }
  return undefined;
}

/** Offsets worth offering as one-click suggestions for the connected chip. */
export function suggestedOffsets(target: ChipTarget): { offset: number; role: 'merged' | 'bootloader' | 'partition-table' | 'app' }[] {
  const list: { offset: number; role: 'merged' | 'bootloader' | 'partition-table' | 'app' }[] = [{ offset: 0, role: 'merged' }];
  if (target.bootloaderOffset !== 0) list.push({ offset: target.bootloaderOffset, role: 'bootloader' });
  list.push({ offset: PARTITION_TABLE_OFFSET, role: 'partition-table' }, { offset: APP_OFFSET, role: 'app' });
  return list;
}
