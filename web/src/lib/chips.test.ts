import { describe, expect, it } from 'vitest';
import { SOURCES } from '../catalog';
import { CHIPS, chipByName, chipNameById, targetFor, usbBridgeName } from './chips';

describe('chip table', () => {
  it('uses the IMAGE_CHIP_ID values of esptool', () => {
    const expected: Record<string, number> = {
      ESP32: 0, 'ESP32-S2': 2, 'ESP32-C3': 5, 'ESP32-S3': 9, 'ESP32-C2': 12, 'ESP32-C6': 13, 'ESP32-H2': 16,
      'ESP32-P4': 18, 'ESP32-C61': 20, 'ESP32-C5': 23, 'ESP32-H21': 25, 'ESP32-H4': 28, 'ESP32-E22': 31, 'ESP32-S31': 32,
    };
    for (const [name, id] of Object.entries(expected)) expect(chipByName(name)?.imageChipId, name).toBe(id);
    expect(chipByName('ESP8266')?.imageChipId).toBeUndefined();
    expect(new Set(CHIPS.map((c) => c.imageChipId).filter((x) => x !== undefined)).size).toBe(14);
  });

  it('uses the bootloader offsets of esptool', () => {
    const at0 = ['ESP32-S3', 'ESP32-C3', 'ESP32-C2', 'ESP32-C6', 'ESP32-C61', 'ESP32-H2', 'ESP32-H21'];
    for (const n of at0) expect(chipByName(n)?.bootloaderOffset, n).toBe(0);
    for (const n of ['ESP32', 'ESP32-S2']) expect(chipByName(n)?.bootloaderOffset, n).toBe(0x1000);
    for (const n of ['ESP32-C5', 'ESP32-P4', 'ESP32-H4']) expect(chipByName(n)?.bootloaderOffset, n).toBe(0x2000);
  });

  it('maps ids back to names', () => {
    expect(chipNameById(9)).toBe('ESP32-S3');
    expect(chipNameById(1234)).toBeUndefined();
  });

  it('catalog offsets equal the bootloader offset of each chip (ESP32-S2 is 0x1000, not 0x0)', () => {
    expect(SOURCES.length).toBeGreaterThanOrEqual(4);
    for (const s of SOURCES) {
      const chip = chipByName(s.chip);
      expect(chip, s.chip).toBeDefined();
      expect(s.offset, s.id).toBe(chip!.bootloaderOffset);
    }
    expect(SOURCES.find((s) => s.chip === 'ESP32-S2')?.offset).toBe(0x1000);
    expect(SOURCES.find((s) => s.chip === 'ESP32')?.offset).toBe(0x1000);
    expect(SOURCES.find((s) => s.chip === 'ESP32-S3')?.offset).toBe(0);
    expect(SOURCES.find((s) => s.chip === 'ESP32-C3')?.offset).toBe(0);
  });

  it('builds targets with esptool-js fallbacks for unknown chips', () => {
    expect(targetFor('ESP32-S3', 1024)).toEqual({ name: 'ESP32-S3', imageChipId: 9, bootloaderOffset: 0, flashBytes: 1024 });
    expect(targetFor('ESP32-X9', undefined, { imageChipId: 99, bootloaderOffset: 0x2000 })).toEqual({ name: 'ESP32-X9', imageChipId: 99, bootloaderOffset: 0x2000 });
    expect(targetFor('ESP8266').imageChipId).toBeUndefined();
  });

  it('names common USB bridges by vendor id', () => {
    expect(usbBridgeName(0x10c4)).toContain('CP210x');
    expect(usbBridgeName(0x1a86)).toContain('CH340');
    expect(usbBridgeName(0x0403)).toContain('FTDI');
    expect(usbBridgeName(0x303a)).toContain('Espressif');
    expect(usbBridgeName(0x1234)).toBeUndefined();
    expect(usbBridgeName(undefined)).toBeUndefined();
  });
});
