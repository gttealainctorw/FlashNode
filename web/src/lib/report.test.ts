import { describe, expect, it } from 'vitest';
import { backupFileName, csvCell, csvSafe, logFileName, offsetSummary, recordsToCsv, reportFileName, stampForFile, type JobRecord } from './report';

const record = (over: Partial<JobRecord> = {}): JobRecord => ({
  timestamp: '2026-12-10T15:30:45', port: 'USB 303A:1001', chip: 'ESP32-S3', mac: 'AA:BB:CC:DD:EE:FF', firmwareName: 'fw.bin',
  firmwareSha256: 'ab'.repeat(32), offsetSummary: 'fw.bin@0x0', baud: 460800, result: 'ok', error: '', ...over,
});

describe('csvSafe (formula injection)', () => {
  it.each(['=1+1', '+SUM(A1)', '-2', '@cmd', '\tx', '\rx'])('prefixes %j with an apostrophe', (v) => {
    expect(csvSafe(v)).toBe("'" + v);
  });
  it('leaves ordinary text and numbers alone', () => {
    expect(csvSafe('firmware.bin')).toBe('firmware.bin');
    expect(csvSafe(460800)).toBe('460800');
    expect(csvSafe(null)).toBe('');
    expect(csvSafe(undefined)).toBe('');
  });
});

describe('recordsToCsv', () => {
  it('starts with a BOM and the header, and uses CRLF', () => {
    const csv = recordsToCsv([record()]);
    expect(csv.startsWith('\ufefftimestamp,port,chip,mac,firmware_name,firmware_sha256,offset_summary,baud,result,error\r\n')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
  });
  it('neutralises formulas coming from file names or errors', () => {
    const csv = recordsToCsv([record({ firmwareName: '=HYPERLINK("http://x")', error: '@evil' })]);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain("'@evil");
    expect(csv).not.toMatch(/,=HYPERLINK/);
  });
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('l1\nl2')).toBe('"l1\nl2"');
    expect(csvCell('plain')).toBe('plain');
  });
});

describe('file names', () => {
  const date = new Date(2026, 11, 10, 15, 30, 45);
  it('names the backup after the MAC and the date', () => {
    expect(stampForFile(date)).toBe('20261210-153045');
    expect(backupFileName('A1:B2:C3:D4:E5:F6', date)).toBe('backup_a1b2c3d4e5f6_20261210-153045.bin');
    expect(backupFileName(undefined, date)).toBe('backup_unknown_20261210-153045.bin');
  });
  it('never lets a hostile MAC string into the file name', () => {
    expect(backupFileName('../../etc/passwd', date)).toMatch(/^backup_[0-9a-f]+_20261210-153045\.bin$/);
  });
  it('names reports and logs', () => {
    expect(reportFileName(date)).toBe('flashnode_report_20261210-153045.csv');
    expect(logFileName(date)).toBe('flashnode_log_20261210-153045.txt');
  });
  it('summarises parts with hex offsets', () => {
    expect(offsetSummary([{ name: 'a.bin', offset: 0 }, { name: 'b.bin', offset: 0x10000 }])).toBe('a.bin@0x0; b.bin@0x10000');
  });
});
