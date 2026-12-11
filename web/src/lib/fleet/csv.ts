/**
 * CSV writer for spreadsheets, with the SAME formula-injection protection as the desktop app (`app/report.py`):
 * a cell whose text starts with `=`, `+`, `-`, `@`, TAB or CR gets a leading apostrophe, so Excel/Sheets treat
 * it as text. Quoting follows Python's `csv.writer` (QUOTE_MINIMAL, `\r\n` line ends) and the UTF-8 BOM is
 * written by default so Excel reads accents correctly.
 */

/** Same list as `_FORMULA_PREFIXES` in app/report.py. */
export const FORMULA_PREFIXES: readonly string[] = ['=', '+', '-', '@', '\t', '\r'];

/**
 * Neutralises spreadsheet formulas. Mirrors `csv_safe`: `null`/`undefined` become an empty string, everything
 * else is converted with `String()` first (so the number -5 becomes `'-5`, exactly like the desktop report).
 */
export function csvSafe(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value);
  return FORMULA_PREFIXES.some((p) => text.startsWith(p)) ? `'${text}` : text;
}

/** Quotes a field the way Python's csv module does (only when it contains `,`, `"`, CR or LF). */
function quoteField(field: string): string {
  return /[",\r\n]/.test(field) ? `"${field.replace(/"/g, '""')}"` : field;
}

export interface CsvOptions {
  /** Prepend the UTF-8 byte order mark so Excel detects UTF-8. Default true (as on the desktop). */
  readonly bom?: boolean;
  /** Line terminator. Default `\r\n` (Python's csv default). */
  readonly eol?: '\r\n' | '\n';
}

/** Serialises rows (first row = header if you pass one) after applying {@link csvSafe} to every cell. */
export function toCsv(rows: readonly (readonly unknown[])[], options: CsvOptions = {}): string {
  const eol = options.eol ?? '\r\n';
  const lines = rows.map((row) => {
    if (row.length === 1 && csvSafe(row[0]) === '') return '""'; // Python writes a lone empty field as ""
    return row.map((cell) => quoteField(csvSafe(cell))).join(',');
  });
  const body = lines.map((l) => l + eol).join('');
  return (options.bom === false ? '' : '﻿') + body;
}

/** Header + records, with each record given as an object keyed by the header names. */
export function recordsToCsv<K extends string>(
  header: readonly K[],
  records: readonly Readonly<Record<K, unknown>>[],
  options: CsvOptions = {},
): string {
  return toCsv([header, ...records.map((r) => header.map((k) => r[k]))], options);
}

/** Minimal RFC 4180 reader (quoted fields, doubled quotes, CRLF/LF, BOM). Used for tests and for importing. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let any = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      any = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      any = true;
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      any = false;
    } else {
      field += ch;
      any = true;
    }
  }
  if (any || field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Wraps CSV text in a downloadable Blob (`text/csv; charset=utf-8`). */
export function csvBlob(csv: string): Blob {
  return new Blob([csv], { type: 'text/csv;charset=utf-8' });
}

// -------------------------------------------------------------------------------------------------
// Desktop-compatible job report (same columns as app/report.py JobRecord)
// -------------------------------------------------------------------------------------------------

export const JOB_COLUMNS = [
  'timestamp',
  'port',
  'chip',
  'mac',
  'firmware_name',
  'firmware_sha256',
  'offset_summary',
  'baud',
  'result',
  'error',
] as const;

export interface JobRecord {
  readonly timestamp: string;
  readonly port: string;
  readonly chip: string;
  readonly mac: string;
  readonly firmware_name: string;
  readonly firmware_sha256: string;
  readonly offset_summary: string;
  readonly baud: number | string;
  readonly result: string;
  readonly error?: string;
}

/** CSV with exactly the columns of the desktop report. */
export function jobRecordsToCsv(records: readonly JobRecord[], options: CsvOptions = {}): string {
  return recordsToCsv(
    JOB_COLUMNS,
    records.map((r) => ({ ...r, error: r.error ?? '' })),
    options,
  );
}
