/** Job report exports: spreadsheet-safe CSV (same protection as the desktop app's `report.py`) and file names. */

export interface JobRecord {
  readonly timestamp: string;
  readonly port: string;
  readonly chip: string;
  readonly mac: string;
  readonly firmwareName: string;
  readonly firmwareSha256: string;
  readonly offsetSummary: string;
  readonly baud: number | string;
  readonly result: string;
  readonly error: string;
}

export const CSV_COLUMNS = ['timestamp', 'port', 'chip', 'mac', 'firmware_name', 'firmware_sha256', 'offset_summary', 'baud', 'result', 'error'] as const;

const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

/** Neutralises spreadsheet formulas: cells starting with = + - @ tab or CR get a leading apostrophe. */
export function csvSafe(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return FORMULA_PREFIXES.some((p) => text.startsWith(p)) ? `'${text}` : text;
}

/** RFC 4180 quoting for one already-safe cell. */
export function csvCell(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** UTF-8 CSV with BOM (so Excel reads accents) and CRLF line ends. */
export function recordsToCsv(records: readonly JobRecord[]): string {
  const rows = records.map((r) =>
    [r.timestamp, r.port, r.chip, r.mac, r.firmwareName, r.firmwareSha256, r.offsetSummary, r.baud, r.result, r.error].map((v) => csvCell(csvSafe(v))).join(','),
  );
  return '\ufeff' + [CSV_COLUMNS.join(','), ...rows].join('\r\n') + '\r\n';
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** `20261210-153045` in local time. */
export function stampForFile(date: Date): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** `backup_<mac>_<date>.bin`, e.g. `backup_a1b2c3d4e5f6_20261210-153045.bin`. */
export function backupFileName(mac: string | undefined, date: Date): string {
  const cleanMac = mac ? mac.replace(/[^0-9a-fA-F]/g, '').toLowerCase() : '';
  return `backup_${cleanMac || 'unknown'}_${stampForFile(date)}.bin`;
}

export const reportFileName = (date: Date): string => `flashnode_report_${stampForFile(date)}.csv`;
export const logFileName = (date: Date): string => `flashnode_log_${stampForFile(date)}.txt`;

/** `0x10000 (1.2 MiB), 0x0 (4 KiB)`-style summary for the CSV. */
export function offsetSummary(parts: readonly { offset: number; name: string }[]): string {
  return parts.map((p) => `${p.name}@0x${p.offset.toString(16).toUpperCase()}`).join('; ');
}
