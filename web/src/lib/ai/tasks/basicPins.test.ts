import { describe, expect, it } from 'vitest';
import { basicPinValidator } from './basicPins';

describe('basicPinValidator (fallback)', () => {
  it('knows flash, strapping and input-only pins of the ESP32', () => {
    const v = basicPinValidator('ESP32-D0WD-V3 (revision v3.1)');
    expect(v(6).level).toBe('error');
    expect(v(2).level).toBe('warn');
    expect(v(34).message).toMatch(/entrada/);
    expect(v(4).level).toBe('ok');
    expect(v(40).level).toBe('error');
  });
  it('picks the right family and language', () => {
    expect(basicPinValidator('ESP32-C3 (QFN32)')(12).level).toBe('error');
    expect(basicPinValidator('ESP32-S3', 'en')(19).message).toMatch(/USB/);
    expect(basicPinValidator('ESP32-S3')(35).level).toBe('ok');
    expect(basicPinValidator('ESP8266EX')(16).level).toBe('ok');
  });
  it('is silent for unknown chips except impossible numbers', () => {
    const v = basicPinValidator(undefined);
    expect(v(6).level).toBe('ok');
    expect(v(99).level).toBe('error');
  });
});
