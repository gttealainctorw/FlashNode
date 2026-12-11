import { describe, expect, it } from 'vitest';
import { csvBlob, csvSafe, jobRecordsToCsv, JOB_COLUMNS, parseCsv, recordsToCsv, toCsv, type JobRecord } from './csv';

// Mirrors tests/test_report.py of the desktop app.
const record = (over: Partial<JobRecord> = {}): JobRecord => ({
  timestamp: '2026-12-10T10:00:00',
  port: 'COM3',
  chip: 'esp32',
  mac: 'aa:bb:cc:dd:ee:ff',
  firmware_name: 'MicroPython v1.24.0',
  firmware_sha256: 'ab'.repeat(32),
  offset_summary: '0x1000',
  baud: 460800,
  result: 'OK',
  error: '',
  ...over,
});

describe('csvSafe (same cases as the desktop tests)', () => {
  it('handles null, numbers and formulas', () => {
    expect(csvSafe(null)).toBe('');
    expect(csvSafe(undefined)).toBe('');
    expect(csvSafe(115200)).toBe('115200');
    expect(csvSafe('=1')).toBe("'=1");
  });

  it('neutralises every dangerous prefix', () => {
    const evil = ["=cmd|' /C calc'!A0", '+SUM(1+1)', '-2+3', '@SUM(A1)', '\t=1', '\r=1', 'plain', ''];
    for (const original of evil) {
      const cell = csvSafe(original);
      if (['=', '+', '-', '@', '\t', '\r'].includes(original.slice(0, 1))) expect(cell).toBe("'" + original);
      else expect(cell).toBe(original);
    }
  });

  it('only the first character matters', () => {
    expect(csvSafe('a=1')).toBe('a=1');
    expect(csvSafe(' =1')).toBe(' =1'); // same as Python: leading space is not a prefix
    expect(csvSafe(-5)).toBe("'-5"); // str(-5) starts with "-" in Python too
    expect(csvSafe(0)).toBe('0');
    expect(csvSafe(false)).toBe('false');
  });
});

describe('toCsv', () => {
  it('writes the BOM, CRLF and desktop columns', () => {
    const csv = jobRecordsToCsv([record(), record({ port: 'COM4', result: 'ERROR', error: 'No response' })]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.endsWith('\r\n')).toBe(true);
    const rows = parseCsv(csv);
    expect(rows[0]).toEqual(['timestamp', 'port', 'chip', 'mac', 'firmware_name', 'firmware_sha256', 'offset_summary', 'baud', 'result', 'error']);
    expect(rows[0]).toEqual([...JOB_COLUMNS]);
    expect(rows[1]!.slice(1, 4)).toEqual(['COM3', 'esp32', 'aa:bb:cc:dd:ee:ff']);
    expect(rows[2]!.slice(8)).toEqual(['ERROR', 'No response']);
    expect(rows).toHaveLength(3);
  });

  it('can omit the BOM and use LF', () => {
    const csv = toCsv([['a', 'b']], { bom: false, eol: '\n' });
    expect(csv).toBe('a,b\n');
  });

  it('neutralises injection in a full export', () => {
    const evil = ["=cmd|' /C calc'!A0", '+SUM(1+1)', '-2+3', '@SUM(A1)', '\t=1', '\r=1', 'plain', ''];
    const csv = jobRecordsToCsv(evil.map((v) => record({ firmware_name: v })));
    const cells = parseCsv(csv).slice(1).map((r) => r[4]);
    evil.forEach((original, i) => {
      if (['=', '+', '-', '@', '\t', '\r'].includes(original.slice(0, 1))) expect(cells[i]).toBe("'" + original);
      else expect(cells[i]).toBe(original);
    });
  });

  it('round-trips commas, quotes and newlines', () => {
    const tricky = 'bad, "quoted"\nsecond line';
    const rows = parseCsv(jobRecordsToCsv([record({ error: tricky })]));
    expect(rows[1]![9]).toBe(tricky);
  });

  it('quotes like Python (minimal) and writes lone empty field as ""', () => {
    expect(toCsv([['a b', 'c,d', 'e"f', '']], { bom: false })).toBe('a b,"c,d","e""f",\r\n');
    expect(toCsv([['']], { bom: false })).toBe('""\r\n');
    expect(toCsv([[]], { bom: false })).toBe('\r\n');
    expect(toCsv([], { bom: false })).toBe('');
  });

  it('keeps accents and unicode', () => {
    const rows = parseCsv(toCsv([['ñandú ✓', 'código']]));
    expect(rows[0]).toEqual(['ñandú ✓', 'código']);
  });
});

describe('recordsToCsv', () => {
  it('maps objects to the header order', () => {
    const csv = recordsToCsv(['b', 'a'] as const, [{ a: 1, b: '=x' }], { bom: false });
    expect(csv).toBe("b,a\r\n'=x,1\r\n");
  });
});

describe('parseCsv', () => {
  it('handles CRLF, LF, bare CR, missing final newline, and BOM', () => {
    expect(parseCsv('﻿a,b\r\nc,d')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parseCsv('a\nb\n')).toEqual([['a'], ['b']]);
    expect(parseCsv('a\rb')).toEqual([['a'], ['b']]);
    expect(parseCsv('"a""b",""\n')).toEqual([['a"b', '']]);
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('a,\n')).toEqual([['a', '']]);
  });
});

describe('csvBlob', () => {
  it('creates a UTF-8 text/csv blob', async () => {
    const blob = csvBlob('﻿a');
    expect(blob.type).toBe('text/csv;charset=utf-8');
    expect(blob.size).toBe(4); // BOM (3 bytes) + a
  });
});
