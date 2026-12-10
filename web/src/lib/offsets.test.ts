import { describe, expect, it } from 'vitest';
import { formatBytes, formatOffset, parseOffset } from './offsets';

describe('parseOffset', () => {
  it('parses hex in any case, with underscores and spaces', () => {
    expect(parseOffset('0x1000')).toEqual({ ok: true, value: 0x1000 });
    expect(parseOffset(' 0X10000 ')).toEqual({ ok: true, value: 0x10000 });
    expect(parseOffset('0xdead_beef')).toEqual({ ok: true, value: 0xdeadbeef });
    expect(parseOffset('0x0')).toEqual({ ok: true, value: 0 });
  });
  it('parses plain decimal', () => {
    expect(parseOffset('65536')).toEqual({ ok: true, value: 65536 });
  });
  it('rejects empty, malformed and out-of-range input', () => {
    expect(parseOffset('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseOffset('   ')).toEqual({ ok: false, reason: 'empty' });
    for (const bad of ['0x', 'x1000', '0xZZ', '1000h', '-1', '1.5', '0x10 00', '1e3']) {
      expect(parseOffset(bad), bad).toEqual({ ok: false, reason: 'format' });
    }
    expect(parseOffset('0x100000000')).toEqual({ ok: false, reason: 'range' });
    expect(parseOffset('99999999999999999999')).toEqual({ ok: false, reason: 'range' });
  });
});

describe('formatting', () => {
  it('formats offsets and sizes', () => {
    expect(formatOffset(0x1000)).toBe('0x1000');
    expect(formatOffset(0)).toBe('0x0');
    expect(formatBytes(4 * 1024 * 1024)).toBe('4 MiB');
    expect(formatBytes(1536)).toBe('1.5 KiB');
    expect(formatBytes(12)).toBe('12 B');
  });
});
