import { describe, expect, it } from 'vitest';
import { BAUD_RATES, DEFAULT_BAUD, fallbackBaud, isKnownBaud, ROM_BAUD } from './baud';

describe('baud policy', () => {
  it('offers the three documented speeds and a default among them', () => {
    expect([...BAUD_RATES]).toEqual([115200, 460800, 921600]);
    expect(BAUD_RATES).toContain(DEFAULT_BAUD);
  });
  it('falls back to 115200 after a failure at a faster speed', () => {
    expect(fallbackBaud(921600, new Error('timeout'))).toBe(ROM_BAUD);
    expect(fallbackBaud(460800)).toBe(ROM_BAUD);
  });
  it('never retries at the slowest speed', () => {
    expect(fallbackBaud(115200, new Error('x'))).toBeUndefined();
    expect(fallbackBaud(9600)).toBeUndefined();
  });
  it('never retries after a cancellation', () => {
    const abort = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    expect(fallbackBaud(921600, abort)).toBeUndefined();
  });
  it('recognises known speeds', () => {
    expect(isKnownBaud(460800)).toBe(true);
    expect(isKnownBaud(9600)).toBe(false);
  });
});
