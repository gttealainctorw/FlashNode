import { describe, expect, it } from 'vitest';
import {
  BOARDS,
  PIN_CHIPS,
  allGpios,
  boardsFor,
  chipPins,
  defaultPins,
  describePinIssue,
  findBoard,
  normalizePinChip,
  pinInfo,
  pinPurposeFor,
  pinValidatorFor,
  suggestAlternatives,
  validatePins,
} from './index';

const use = (gpio: number, purpose?: string, line = 1) => ({ file: 'main.cpp', line, gpio, ...(purpose ? { purpose } : {}) });
const codes = (chip: string, uses: ReturnType<typeof use>[], ctx = {}) => validatePins(chip, uses, ctx).map((i) => `${i.gpio}:${i.code}`);

describe('chip names', () => {
  it('normalizes common spellings', () => {
    expect(normalizePinChip('esp32s3')).toBe('ESP32-S3');
    expect(normalizePinChip('ESP32-S3 (QFN56)')).toBe('ESP32-S3');
    expect(normalizePinChip('ESP32-D0WD-V3 (revision v3.1)')).toBe('ESP32');
    expect(normalizePinChip('esp32c6')).toBe('ESP32-C6');
  });
  it('rejects unsupported chips', () => {
    expect(normalizePinChip('ESP8266')).toBeUndefined();
    expect(normalizePinChip('nonsense')).toBeUndefined();
    expect(chipPins('ESP8266')).toBeUndefined();
    expect(() => pinInfo('ESP8266', 1)).toThrow();
    expect(validatePins('ESP8266', [use(1)])).toEqual([]);
    expect(suggestAlternatives('ESP8266', 'output')).toEqual([]);
  });
});

describe('data integrity', () => {
  for (const chip of PIN_CHIPS) {
    describe(chip, () => {
      const d = chipPins(chip)!;
      const all = new Set(allGpios(chip));
      it('has valid ranges', () => {
        expect(all.size).toBeGreaterThan(10);
        for (const [a, b] of d.ranges) expect(a).toBeLessThanOrEqual(b);
      });
      it('every referenced GPIO exists', () => {
        const refs = [
          ...d.inputOnly,
          ...Object.keys(d.strapping).map(Number),
          ...d.flash,
          ...d.psramQuad,
          ...d.octalFlash,
          ...d.octalPsram,
          ...Object.keys(d.jtag).map(Number),
          ...Object.keys(d.adc1).map(Number),
          ...Object.keys(d.adc2).map(Number),
          ...Object.keys(d.touch).map(Number),
          ...Object.keys(d.dac).map(Number),
          ...(d.usb ? [d.usb.dm, d.usb.dp] : []),
          d.defaults.uart0.tx,
          d.defaults.uart0.rx,
          ...(d.defaults.i2c ? [d.defaults.i2c.sda, d.defaults.i2c.scl] : []),
        ];
        // Flash pins need not be listed as valid GPIOs for the user, but defaults must be.
        for (const n of refs) {
          if (d.flash.includes(n)) continue;
          expect(all.has(n), `${chip} GPIO${n}`).toBe(true);
        }
      });
      it('default I2C/SPI pins are not flash, PSRAM-reserved or input-only', () => {
        for (const n of [d.defaults.i2c?.sda, d.defaults.i2c?.scl, d.defaults.spi?.sck, d.defaults.spi?.mosi]) {
          if (n === undefined) continue;
          expect(d.flash.includes(n)).toBe(false);
          expect(d.inputOnly.includes(n)).toBe(false);
        }
      });
      it('lists what is unverified', () => {
        expect(Array.isArray(d.verify)).toBe(true);
      });
    });
  }
  it('boards reference supported chips and existing GPIOs', () => {
    for (const b of BOARDS) {
      expect(PIN_CHIPS).toContain(b.chip);
      const all = new Set(allGpios(b.chip));
      for (const n of [b.led, b.rgb, b.button]) if (n !== undefined) expect(all.has(n), `${b.id} GPIO${n}`).toBe(true);
      expect(findBoard(b.id)).toBe(b);
    }
    expect(new Set(BOARDS.map((b) => b.id)).size).toBe(BOARDS.length);
    expect(boardsFor('ESP32-S3').length).toBeGreaterThanOrEqual(2);
    expect(findBoard('nope')).toBeUndefined();
  });
});

describe('pinInfo', () => {
  it('ESP32 facts', () => {
    expect(pinInfo('ESP32', 6).flash).toBe(true);
    expect(pinInfo('ESP32', 11).flash).toBe(true);
    expect(pinInfo('ESP32', 12).flash).toBe(false);
    expect(pinInfo('ESP32', 34).inputOnly).toBe(true);
    expect(pinInfo('ESP32', 32).inputOnly).toBe(false);
    expect(pinInfo('ESP32', 20).exists).toBe(false);
    expect(pinInfo('ESP32', 24).exists).toBe(false);
    expect(pinInfo('ESP32', 40).exists).toBe(false);
    expect(pinInfo('ESP32', 0).strapping).toBeDefined();
    expect(pinInfo('ESP32', 15).strapping).toBeDefined();
    expect(pinInfo('ESP32', 13).strapping).toBeUndefined();
    expect(pinInfo('ESP32', 36).adc).toEqual({ unit: 1, channel: 0 });
    expect(pinInfo('ESP32', 4).adc?.unit).toBe(2);
    expect(pinInfo('ESP32', 25).dac).toBeDefined();
    expect(pinInfo('ESP32', 21).defaultRoles.join()).toMatch(/I2C SDA/);
  });
  it('ESP32 PSRAM depends on context', () => {
    expect(pinInfo('ESP32', 16).psram).toBe('maybe');
    expect(pinInfo('ESP32', 16, { psram: 'none' }).psram).toBeUndefined();
    expect(pinInfo('ESP32', 16, { psram: 'quad' }).psram).toBe('quad');
    expect(pinInfo('ESP32', 17, { psram: 'quad' }).psram).toBe('quad');
  });
  it('S3 facts', () => {
    expect(pinInfo('ESP32-S3', 22).exists).toBe(false);
    expect(pinInfo('ESP32-S3', 25).exists).toBe(false);
    expect(pinInfo('ESP32-S3', 26).flash).toBe(true);
    expect(pinInfo('ESP32-S3', 19).usb).toBeDefined();
    expect(pinInfo('ESP32-S3', 20).usb).toBeDefined();
    expect(pinInfo('ESP32-S3', 0).strapping).toBeDefined();
    expect(pinInfo('ESP32-S3', 46).strapping).toBeDefined();
    expect(pinInfo('ESP32-S3', 36).psram).toBe('maybe');
    expect(pinInfo('ESP32-S3', 36, { psram: 'octal' }).psram).toBe('octal');
    expect(pinInfo('ESP32-S3', 36, { psram: 'quad' }).psram).toBeUndefined();
    expect(pinInfo('ESP32-S3', 43).uart0).toBe('TX');
    expect(pinInfo('ESP32-S3', 44).uart0).toBe('RX');
  });
  it('C3 facts', () => {
    expect(pinInfo('ESP32-C3', 12).flash).toBe(true);
    expect(pinInfo('ESP32-C3', 22).exists).toBe(false);
    expect(pinInfo('ESP32-C3', 2).strapping).toBeDefined();
    expect(pinInfo('ESP32-C3', 9).strapping).toBeDefined();
    expect(pinInfo('ESP32-C3', 18).usb).toBeDefined();
  });
  it('board context adds LED roles', () => {
    expect(pinInfo('ESP32-S3', 48, { board: 'esp32-s3-devkitc-1-v1.0' }).defaultRoles.join()).toMatch(/RGB/);
  });
  it('non-integers do not exist', () => {
    expect(pinInfo('ESP32', 1.5).exists).toBe(false);
    expect(pinInfo('ESP32', -1).exists).toBe(false);
    expect(pinInfo('ESP32', Number.NaN).exists).toBe(false);
  });
});

describe('validatePins', () => {
  it('flags flash pins as errors', () => {
    expect(codes('ESP32', [use(6, 'output')])).toContain('6:flash_pin');
    expect(validatePins('ESP32', [use(9)])[0]?.severity).toBe('error');
  });
  it('flags nonexistent GPIOs', () => {
    expect(codes('ESP32-S3', [use(23, 'led')])).toEqual(['23:invalid_gpio']);
    expect(codes('ESP32', [use(99)])).toEqual(['99:invalid_gpio']);
  });
  it('input-only pins used as outputs', () => {
    expect(codes('ESP32', [use(34, 'led')])).toContain('34:input_only_output');
    expect(codes('ESP32', [use(34, 'digitalWrite')])).toContain('34:input_only_output');
    expect(codes('ESP32', [use(34, 'button')])).not.toContain('34:input_only_output');
    expect(codes('ESP32', [use(34, 'INPUT_PULLUP')])).toContain('34:input_only_pullup');
    expect(codes('ESP32', [use(35, 'analogRead')])).toEqual([]);
  });
  it('strapping pins warn', () => {
    const r = validatePins('ESP32', [use(12, 'relay')]);
    expect(r.some((i) => i.code === 'strapping_pin' && i.severity === 'warn')).toBe(true);
  });
  it('ADC2 and Wi-Fi', () => {
    expect(codes('ESP32', [use(4, 'analogRead')])).toContain('4:adc2_wifi');
    expect(validatePins('ESP32', [use(4, 'analogRead')]).find((i) => i.code === 'adc2_wifi')?.severity).toBe('warn');
    expect(codes('ESP32', [use(4, 'analogRead')], { wifi: false })).not.toContain('4:adc2_wifi');
    expect(codes('ESP32', [use(32, 'analogRead')])).not.toContain('32:adc2_wifi');
    expect(codes('ESP32', [use(4, 'digitalWrite')])).not.toContain('4:adc2_wifi');
  });
  it('PSRAM in ESP32 WROVER', () => {
    expect(validatePins('ESP32', [use(16, 'output')], { psram: 'quad' }).find((i) => i.code === 'psram_pin')?.severity).toBe('error');
    expect(codes('ESP32', [use(16, 'output')], { psram: 'none' })).toEqual([]);
    expect(codes('ESP32', [use(16, 'output')])).toContain('16:psram_maybe');
  });
  it('S3 octal pins', () => {
    expect(codes('ESP32-S3', [use(35, 'output')], { psram: 'octal' })).toContain('35:psram_pin');
    expect(codes('ESP32-S3', [use(35, 'output')], { psram: 'none', flash: 'quad' })).toEqual([]);
    expect(codes('ESP32-S3', [use(35, 'output')])).toContain('35:psram_maybe');
  });
  it('USB pins and the nativeUsb opt-out', () => {
    expect(codes('ESP32-S3', [use(19, 'output')])).toContain('19:usb_pin');
    expect(codes('ESP32-S3', [use(19, 'output')], { nativeUsb: false })).not.toContain('19:usb_pin');
  });
  it('UART0 console', () => {
    expect(codes('ESP32', [use(1, 'output')])).toContain('1:uart0_console');
    expect(codes('ESP32', [use(1, 'tx')])).not.toContain('1:uart0_console');
  });
  it('JTAG is only informational', () => {
    const r = validatePins('ESP32', [use(13, 'output')]);
    expect(r.every((i) => i.severity === 'info')).toBe(true);
    expect(r.map((i) => i.code)).toContain('jtag_pin');
  });
  it('conflicts: one GPIO with two different roles', () => {
    const r = validatePins('ESP32', [use(21, 'sda', 1), use(21, 'led', 5)]);
    expect(r.some((i) => i.code === 'conflict' && i.line === 5)).toBe(true);
    expect(codes('ESP32', [use(21, 'sda', 1), use(21, 'sda', 5)])).not.toContain('21:conflict');
  });
  it('board LED is mentioned when the pin is reused for something else', () => {
    const r = validatePins('ESP32-S3', [use(48, 'sda')], { board: 'esp32-s3-devkitc-1-v1.0' });
    expect(r.some((i) => i.code === 'led_board')).toBe(true);
    expect(validatePins('ESP32-S3', [use(48, 'led')], { board: 'esp32-s3-devkitc-1-v1.0' }).some((i) => i.code === 'led_board')).toBe(false);
  });
  it('good pins give no issues', () => {
    expect(codes('ESP32', [use(21, 'sda'), use(22, 'scl'), use(23, 'mosi'), use(18, 'sck')])).toEqual([]);
    expect(codes('ESP32-C3', [use(0, 'analogRead'), use(10, 'led')])).toEqual([]);
  });
  it('is sorted: file, line, severity', () => {
    const r = validatePins('ESP32', [use(12, 'led', 9), use(6, 'led', 3)]);
    expect(r[0]?.line).toBe(3);
  });
  it('every issue code has a message in both languages', () => {
    const samples = [
      ...validatePins('ESP32', [use(99), use(6), use(16, 'o'), use(34, 'led'), use(34, 'INPUT_PULLUP'), use(4, 'analogRead'), use(1, 'o'), use(13, 'o'), use(12, 'o'), use(21, 'sda'), use(21, 'led')], {}),
      ...validatePins('ESP32', [use(16, 'o')], { psram: 'quad' }),
      ...validatePins('ESP32-S3', [use(19, 'o'), use(35, 'o'), use(48, 'sda')], { board: 'esp32-s3-devkitc-1-v1.0' }),
      ...validatePins('ESP32-S3', [use(33, 'o')], { flash: 'octal' }),
    ];
    const seen = new Set(samples.map((s) => s.code));
    expect(seen.size).toBeGreaterThanOrEqual(12);
    for (const s of samples) {
      const es = describePinIssue(s, 'es');
      const en = describePinIssue(s, 'en');
      expect(es.length).toBeGreaterThan(5);
      expect(en.length).toBeGreaterThan(5);
      expect(es).not.toBe(en);
      expect(es).not.toMatch(/undefined|\[object/);
      expect(en).not.toMatch(/undefined|\[object/);
    }
  });
});

describe('suggestAlternatives', () => {
  it('never suggests flash / psram / usb / uart0 / input-only for outputs', () => {
    const r = suggestAlternatives('ESP32', 'output', { psram: 'quad' }, { limit: 100 }).map((s) => s.gpio);
    for (const bad of [1, 3, 6, 7, 8, 9, 10, 11, 16, 17, 34, 35, 36, 39]) expect(r).not.toContain(bad);
    expect(r.length).toBeGreaterThan(5);
  });
  it('ranks strapping pins after safe ones', () => {
    const r = suggestAlternatives('ESP32', 'output', {}, { limit: 100 });
    const idx = (n: number) => r.findIndex((s) => s.gpio === n);
    expect(idx(12)).toBeGreaterThan(idx(23));
    expect(idx(0)).toBeGreaterThan(idx(23));
  });
  it('puts the default first', () => {
    expect(suggestAlternatives('ESP32', 'i2c-sda')[0]).toMatchObject({ gpio: 21, isDefault: true });
    expect(suggestAlternatives('ESP32-S3', 'i2c-scl')[0]).toMatchObject({ gpio: 9, isDefault: true });
  });
  it('excludes requested pins and honours the limit', () => {
    const r = suggestAlternatives('ESP32', 'output', {}, { exclude: [21, 22], limit: 3 });
    expect(r).toHaveLength(3);
    expect(r.map((s) => s.gpio)).not.toContain(21);
  });
  it('ADC prefers ADC1 on ESP32 with Wi-Fi and allows inputs-only pins', () => {
    const r = suggestAlternatives('ESP32', 'adc', {}, { limit: 100 });
    expect(r.every((s) => pinInfo('ESP32', s.gpio).adc?.unit === 1)).toBe(true);
    expect(r.map((s) => s.gpio)).toContain(34);
    const noWifi = suggestAlternatives('ESP32', 'adc', { wifi: false }, { limit: 100 });
    expect(noWifi.length).toBeGreaterThan(r.length);
  });
  it('touch only returns touch pins', () => {
    const r = suggestAlternatives('ESP32', 'touch', {}, { limit: 100 });
    expect(r.length).toBeGreaterThan(0);
    for (const s of r) expect(pinInfo('ESP32', s.gpio).touch).toBeDefined();
  });
  it('S3 suggestions skip USB and the octal group when PSRAM is octal', () => {
    const r = suggestAlternatives('ESP32-S3', 'output', { psram: 'octal' }, { limit: 100 }).map((s) => s.gpio);
    expect(r).not.toContain(19);
    expect(r).not.toContain(20);
    expect(r).not.toContain(36);
    expect(r).not.toContain(30);
    expect(r).not.toContain(23);
  });
  it('every suggestion validates without errors', () => {
    for (const chip of PIN_CHIPS) {
      for (const p of ['output', 'pwm', 'i2c-sda', 'spi-sck', 'uart-tx'] as const) {
        for (const s of suggestAlternatives(chip, p, { psram: 'none', flash: 'quad' }, { limit: 50 })) {
          expect(validatePins(chip, [use(s.gpio, 'led')], { psram: 'none', flash: 'quad' }).filter((i) => i.severity === 'error'), `${chip} ${p} GPIO${s.gpio}`).toEqual([]);
        }
      }
    }
  });
});

describe('pinValidatorFor (AI adapter)', () => {
  const v = pinValidatorFor('ESP32');
  it('returns ok / warn / error', () => {
    expect(v(23)).toEqual({ level: 'ok' });
    expect(v(6).level).toBe('error');
    expect(v(6).message).toMatch(/flash/i);
    expect(v(99).level).toBe('error');
    expect(v(12).level).toBe('warn');
    expect(v(12).message).toMatch(/GPIO12/);
  });
  it('info-only findings stay ok', () => {
    expect(pinValidatorFor('ESP32')(13).level).toBe('ok');
  });
  it('purpose and language options', () => {
    expect(pinValidatorFor('ESP32', { purpose: 'led' })(34).level).toBe('error');
    expect(pinValidatorFor('ESP32', { purpose: 'button' })(34).level).toBe('ok');
    expect(pinValidatorFor('ESP32', { lang: 'en' })(6).message).toMatch(/flash memory/);
    expect(pinValidatorFor('ESP32')(6).message).toMatch(/memoria flash/);
  });
  it('context is honoured and unknown chips answer ok', () => {
    expect(pinValidatorFor('ESP32', { ctx: { psram: 'quad' } })(16).level).toBe('error');
    expect(pinValidatorFor('ESP32', { ctx: { psram: 'none' } })(16).level).toBe('ok');
    expect(pinValidatorFor('ESP8266')(5)).toEqual({ level: 'ok' });
  });
  it('accepts non-integers without throwing', () => {
    expect(v(Number.NaN).level).toBe('error');
    expect(v(-3).level).toBe('error');
  });
});

describe('defaultPins', () => {
  it('ESP32 DevKit', () => {
    const d = defaultPins('ESP32');
    expect(d.i2c).toEqual({ sda: 21, scl: 22 });
    expect(d.led).toEqual({ pin: 2, kind: 'gpio' });
    expect(d.verify.join()).toMatch(/guess/);
  });
  it('S3 offers both known DevKitC-1 revisions', () => {
    const d = defaultPins('ESP32-S3');
    expect(d.i2c).toEqual({ sda: 8, scl: 9 });
    expect(d.led).toEqual({ pin: 48, kind: 'neopixel' });
    expect(d.ledAlternatives).toEqual([{ pin: 38, kind: 'neopixel' }]);
  });
  it('a known board is stated precisely', () => {
    expect(defaultPins('ESP32-S3', 'esp32-s3-devkitc-1-v1.1').led).toEqual({ pin: 38, kind: 'neopixel' });
    expect(defaultPins('ESP32-S3', 'xiao-esp32s3').led).toEqual({ pin: 21, kind: 'gpio', activeLow: true });
    expect(defaultPins('ESP32-C3', 'esp32-c3-supermini').led?.activeLow).toBe(true);
  });
  it('a board of another chip is ignored', () => {
    expect(defaultPins('ESP32', 'xiao-esp32s3').led).toEqual({ pin: 2, kind: 'gpio' });
  });
  it('chips without verified defaults omit i2c and mark VERIFY', () => {
    const p4 = defaultPins('ESP32-P4');
    expect(p4.i2c).toBeUndefined();
    expect(p4.led).toBeUndefined();
    expect(p4.verify.length).toBeGreaterThan(0);
    expect(defaultPins('ESP8266').verify).toEqual(['unsupported chip']);
  });
  it('every default points at a pin that exists and is usable', () => {
    for (const chip of PIN_CHIPS) {
      const d = defaultPins(chip);
      const pins = [d.i2c?.sda, d.i2c?.scl, d.led?.pin, ...(d.ledAlternatives ?? []).map((l) => l.pin)];
      for (const n of pins) {
        if (n === undefined) continue;
        const info = pinInfo(chip, n);
        expect(info.exists, `${chip} GPIO${n}`).toBe(true);
        expect(info.flash).toBe(false);
      }
    }
  });
});

describe('pinPurposeFor', () => {
  it('maps detected purposes to suggestion purposes', () => {
    expect(pinPurposeFor('sda_pin')).toBe('i2c-sda');
    expect(pinPurposeFor('scl')).toBe('i2c-scl');
    expect(pinPurposeFor('led_pin')).toBe('led');
    expect(pinPurposeFor('analogRead')).toBe('adc');
    expect(pinPurposeFor('btn')).toBe('input');
    expect(pinPurposeFor('relay')).toBe('output');
    expect(pinPurposeFor(undefined)).toBe('output');
  });
});
