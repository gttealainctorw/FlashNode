/**
 * Backup restore validation. A backup is a full flash dump named `backup_<mac>_<date>.bin` (see the Flash panel);
 * restoring means writing it back at 0x0. This module decides whether that is safe and, if so, returns the
 * single-part plan for the existing flasher:
 *
 * - size equals the flash size (a smaller file needs an explicit override, a larger one is refused),
 * - the MAC in the file name equals the connected board's (mismatch needs an explicit override),
 * - the content looks like a flash dump: bootloader magic 0xE9 at the chip's bootloader offset (taken from
 *   `chips.ts`), plus the usual image checks of `image.ts` (chip id, segments, partition table hint).
 *
 * Pure: no I/O. The plan must still go through the normal flasher validation before anything is written.
 */
import { chipByName, targetFor } from '../chips';
import { ESP_IMAGE_MAGIC, MAX_IMAGE_BYTES, PARTITION_TABLE_OFFSET, validatePlan, type Issue, type PlanPart, type PlanReport } from '../image';
import { FLASH_SECTOR } from '../offsets';
import { normalizeMac } from './history';

/** What we need to know about the connected board (a subset of `BoardInfo`). */
export interface RestoreBoard {
  readonly chip: string;
  readonly mac?: string | undefined;
  readonly flashBytes?: number | undefined;
}

export interface RestoreInput {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly board: RestoreBoard;
  /** The user explicitly accepts restoring a backup that belongs to another board. */
  readonly allowMacMismatch?: boolean;
  /** The user explicitly accepts a backup smaller than the flash (the rest of the flash is left untouched). */
  readonly allowSizeMismatch?: boolean;
}

export type RestoreOverride = 'mac' | 'size';

export const RESTORE_ISSUE_CODES = [
  'empty',
  'too_large',
  'size_mismatch',
  'larger_than_flash',
  'flash_unknown',
  'unaligned_length',
  'mac_mismatch',
  'filename_no_mac',
  'board_mac_unknown',
  'not_flash_dump',
  'no_partition_table',
  'chip_unknown',
] as const;
export type RestoreIssueCode = (typeof RESTORE_ISSUE_CODES)[number];

export interface RestoreIssue {
  readonly severity: 'error' | 'warning';
  readonly code: RestoreIssueCode;
  readonly params?: Readonly<Record<string, string | number>>;
  /** Set on errors the user may accept explicitly. */
  readonly overridable?: RestoreOverride;
  /** True when the user accepted it (the issue is then reported as a warning). */
  readonly overridden?: boolean;
}

export interface BackupFileName {
  /** Normalised `aa:bb:cc:dd:ee:ff`. */
  readonly mac?: string;
  /** `YYYY-MM-DD` when the name carries a date. */
  readonly date?: string;
}

export interface RestoreCheck {
  /** True when the backup can be written: no error left after the accepted overrides. */
  readonly ok: boolean;
  /** Single part at 0x0; only present when `ok`. */
  readonly plan?: readonly PlanPart[];
  readonly issues: readonly RestoreIssue[];
  /** Findings of the standard image validation (chip id, segments...). */
  readonly imageIssues: readonly Issue[];
  /** Overridable errors that are still blocking, for the UI to offer as checkboxes. */
  readonly requiredOverrides: readonly RestoreOverride[];
  readonly file: BackupFileName;
  readonly report?: PlanReport;
}

const BACKUP_NAME = /^backup_([0-9a-f]{2}(?:[:-]?[0-9a-f]{2}){5})_(.+?)\.bin$/i;

/** Parses `backup_<mac>_<date>.bin` (any folder prefix is ignored). Unparseable parts are left out. */
export function parseBackupFileName(fileName: string): BackupFileName {
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const m = BACKUP_NAME.exec(base);
  if (!m) return {};
  const mac = normalizeMac(m[1]);
  const d = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(m[2]!);
  let date: string | undefined;
  if (d) {
    const month = Number(d[2]);
    const day = Number(d[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) date = `${d[1]}-${d[2]}-${d[3]}`;
  }
  return { ...(mac ? { mac } : {}), ...(date ? { date } : {}) };
}

const baseName = (fileName: string): string => fileName.split(/[\\/]/).pop() || 'backup.bin';

function allFF(data: Uint8Array): boolean {
  for (let i = 0; i < data.length; i++) if (data[i] !== 0xff) return false;
  return true;
}

/** Validates a backup for restoring onto `board`. Never throws. */
export function validateRestore(input: RestoreInput): RestoreCheck {
  const { bytes, board } = input;
  const issues: RestoreIssue[] = [];
  const file = parseBackupFileName(input.fileName);
  const flash = board.flashBytes;

  const add = (issue: RestoreIssue): void => {
    issues.push(issue);
  };

  if (bytes.length === 0) {
    return { ok: false, issues: [{ severity: 'error', code: 'empty' }], imageIssues: [], requiredOverrides: [], file };
  }
  if (bytes.length > MAX_IMAGE_BYTES) add({ severity: 'error', code: 'too_large', params: { max: MAX_IMAGE_BYTES, size: bytes.length } });
  if (!chipByName(board.chip)) add({ severity: 'warning', code: 'chip_unknown', params: { chip: board.chip } });
  if (bytes.length % FLASH_SECTOR !== 0) add({ severity: 'warning', code: 'unaligned_length', params: { size: bytes.length } });

  // --- size ---------------------------------------------------------------------------------------
  if (flash === undefined) {
    add({ severity: 'warning', code: 'flash_unknown' });
  } else if (bytes.length > flash) {
    add({ severity: 'error', code: 'larger_than_flash', params: { size: bytes.length, flash } });
  } else if (bytes.length < flash) {
    add(
      input.allowSizeMismatch
        ? { severity: 'warning', code: 'size_mismatch', params: { size: bytes.length, flash }, overridable: 'size', overridden: true }
        : { severity: 'error', code: 'size_mismatch', params: { size: bytes.length, flash }, overridable: 'size' },
    );
  }

  // --- MAC ----------------------------------------------------------------------------------------
  const boardMac = normalizeMac(board.mac);
  if (!file.mac) add({ severity: 'warning', code: 'filename_no_mac' });
  else if (!boardMac) add({ severity: 'warning', code: 'board_mac_unknown', params: { fileMac: file.mac } });
  else if (file.mac !== boardMac) {
    const params = { fileMac: file.mac, boardMac };
    add(
      input.allowMacMismatch
        ? { severity: 'warning', code: 'mac_mismatch', params, overridable: 'mac', overridden: true }
        : { severity: 'error', code: 'mac_mismatch', params, overridable: 'mac' },
    );
  }

  // --- content ------------------------------------------------------------------------------------
  const target = targetFor(board.chip, flash);
  const boot = target.bootloaderOffset;
  const blank = allFF(bytes);
  const looksLikeDump = bytes.length > boot && bytes[boot] === ESP_IMAGE_MAGIC;
  if (!looksLikeDump) add({ severity: 'error', code: 'not_flash_dump', params: { address: boot, blank: blank ? 1 : 0 } });
  else if (bytes.length >= PARTITION_TABLE_OFFSET + 2 && !(bytes[PARTITION_TABLE_OFFSET] === 0xaa && bytes[PARTITION_TABLE_OFFSET + 1] === 0x50)) {
    add({ severity: 'warning', code: 'no_partition_table', params: { address: PARTITION_TABLE_OFFSET } });
  }

  const plan: PlanPart[] = [{ name: baseName(input.fileName), offset: 0, data: bytes }];
  const report = validatePlan(plan, target);
  const imageIssues = [...report.issues, ...report.parts.flatMap((p) => p.issues)].filter(
    (i) => !(i.code === 'boot_image_missing' && !looksLikeDump) && !(i.code === 'exceeds_flash' && flash !== undefined && bytes.length > flash),
  );

  const blocking = issues.some((i) => i.severity === 'error') || imageIssues.some((i) => i.severity === 'error');
  const requiredOverrides = [...new Set(issues.filter((i) => i.severity === 'error' && i.overridable).map((i) => i.overridable!))];
  return {
    ok: !blocking,
    ...(blocking ? {} : { plan }),
    issues,
    imageIssues,
    requiredOverrides,
    file,
    report,
  };
}
