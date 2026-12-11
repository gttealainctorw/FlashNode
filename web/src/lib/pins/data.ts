/**
 * GPIO tables per chip. Sources are listed in SOURCES.md. Everything we could not confirm against an
 * official Espressif document is named in `verify` (and surfaced through PinInfo.verify).
 */
import type { ChipPins, PinChip } from './types';

const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const seq = (pins: number[], firstChannel = 0): Record<number, number> => Object.fromEntries(pins.map((p, i) => [p, firstChannel + i]));
const byChannel = (pairs: [number, number][]): Record<number, number> => Object.fromEntries(pairs);

const ESP32: ChipPins = {
  chip: 'ESP32',
  ranges: [[0, 19], [21, 23], [25, 27], [32, 39]],
  inputOnly: range(34, 39),
  strapping: { 0: 'boot_mode', 2: 'boot_mode_low', 5: 'sdio_timing', 12: 'flash_voltage', 15: 'boot_log' },
  flash: range(6, 11),
  psramQuad: [16, 17],
  octalFlash: [],
  octalPsram: [],
  jtag: { 12: 'MTDI', 13: 'MTCK', 14: 'MTMS', 15: 'MTDO' },
  adc1: byChannel([[36, 0], [37, 1], [38, 2], [39, 3], [32, 4], [33, 5], [34, 6], [35, 7]]),
  adc2: byChannel([[4, 0], [0, 1], [2, 2], [15, 3], [13, 4], [12, 5], [14, 6], [27, 7], [25, 8], [26, 9]]),
  touch: byChannel([[4, 0], [0, 1], [2, 2], [15, 3], [13, 4], [12, 5], [14, 6], [27, 7], [33, 8], [32, 9]]),
  dac: { 25: 1, 26: 2 },
  defaults: {
    i2c: { sda: 21, scl: 22, source: 'Arduino-ESP32 (Wire)' },
    spi: { sck: 18, mosi: 23, miso: 19, cs: 5, source: 'Arduino-ESP32 (VSPI); MicroPython SPI(2)' },
    uart0: { tx: 1, rx: 3 },
    uart: [{ id: 2, tx: 17, rx: 16, source: 'Arduino-ESP32 Serial2 / MicroPython UART(2)' }],
  },
  verify: ['strapping GPIO5 role text', 'dac numbering'],
};

const ESP32_S2: ChipPins = {
  chip: 'ESP32-S2',
  ranges: [[0, 21], [26, 46]],
  inputOnly: [46],
  strapping: { 0: 'boot_mode', 45: 'flash_voltage', 46: 'boot_log_rom' },
  flash: range(26, 32),
  psramQuad: [],
  octalFlash: [],
  octalPsram: [],
  usb: { dm: 19, dp: 20 },
  jtag: { 39: 'MTCK', 40: 'MTDO', 41: 'MTDI', 42: 'MTMS' },
  adc1: seq(range(1, 10)),
  adc2: seq(range(11, 20)),
  touch: seq(range(1, 14), 1),
  dac: { 17: 1, 18: 2 },
  defaults: {
    i2c: { sda: 8, scl: 9, source: 'Arduino-ESP32 (esp32s2 variant)' },
    spi: { sck: 36, mosi: 35, miso: 37, cs: 34, source: 'Arduino-ESP32 (esp32s2 variant)' },
    uart0: { tx: 43, rx: 44 },
  },
  verify: ['Arduino default SPI pins', 'USB D-/D+ assignment (19/20)', 'strapping roles'],
};

const ESP32_S3: ChipPins = {
  chip: 'ESP32-S3',
  ranges: [[0, 21], [26, 48]],
  inputOnly: [],
  strapping: { 0: 'boot_mode', 3: 'jtag_source', 45: 'flash_voltage', 46: 'boot_log_rom' },
  flash: range(26, 32),
  psramQuad: [],
  octalFlash: range(33, 37),
  octalPsram: [35, 36, 37],
  usb: { dm: 19, dp: 20 },
  jtag: { 39: 'MTCK', 40: 'MTDO', 41: 'MTDI', 42: 'MTMS' },
  adc1: seq(range(1, 10)),
  adc2: seq(range(11, 20)),
  touch: seq(range(1, 14), 1),
  dac: {},
  defaults: {
    i2c: { sda: 8, scl: 9, source: 'Arduino-ESP32 (ESP32-S3-DevKitC-1 variant)' },
    spi: { sck: 12, mosi: 11, miso: 13, cs: 10, source: 'Arduino-ESP32 (ESP32-S3-DevKitC-1 variant)' },
    uart0: { tx: 43, rx: 44 },
  },
  verify: ['GPIO33/34 usage with octal PSRAM only', 'GPIO3 strapping role text'],
};

const ESP32_C3: ChipPins = {
  chip: 'ESP32-C3',
  ranges: [[0, 21]],
  inputOnly: [],
  strapping: { 2: 'boot_mode_aux', 8: 'boot_mode_aux', 9: 'boot_mode' },
  flash: range(12, 17),
  psramQuad: [],
  octalFlash: [],
  octalPsram: [],
  usb: { dm: 18, dp: 19 },
  jtag: { 4: 'MTMS', 5: 'MTDI', 6: 'MTCK', 7: 'MTDO' },
  adc1: seq(range(0, 4)),
  adc2: { 5: 0 },
  touch: {},
  dac: {},
  defaults: {
    i2c: { sda: 8, scl: 9, source: 'Arduino-ESP32 (esp32c3 variant)' },
    spi: { sck: 4, mosi: 6, miso: 5, cs: 7, source: 'Arduino-ESP32 (esp32c3 variant)' },
    uart0: { tx: 21, rx: 20 },
  },
  verify: ['JTAG pad numbers', 'Arduino default SPI pins'],
};

const ESP32_C6: ChipPins = {
  chip: 'ESP32-C6',
  ranges: [[0, 30]],
  inputOnly: [],
  strapping: { 4: 'jtag_or_boot_aux', 5: 'jtag_or_boot_aux', 8: 'boot_mode_aux', 9: 'boot_mode', 15: 'jtag_source' },
  flash: range(24, 30),
  psramQuad: [],
  octalFlash: [],
  octalPsram: [],
  usb: { dm: 12, dp: 13 },
  jtag: { 4: 'MTMS', 5: 'MTDI', 6: 'MTCK', 7: 'MTDO' },
  adc1: seq(range(0, 6)),
  adc2: {},
  touch: {},
  dac: {},
  defaults: {
    i2c: { sda: 6, scl: 7, source: 'Arduino-ESP32 (esp32c6 variant)' },
    spi: { sck: 21, mosi: 19, miso: 20, cs: 18, source: 'Arduino-ESP32 (esp32c6 variant)' },
    uart0: { tx: 16, rx: 17 },
  },
  verify: ['strapping roles of GPIO4/5/15', 'JTAG pad numbers', 'Arduino default I2C/SPI pins', 'SiP variants do not expose GPIO10-11 and GPIO24-30'],
};

const ESP32_H2: ChipPins = {
  chip: 'ESP32-H2',
  ranges: [[0, 5], [8, 14], [22, 27]],
  inputOnly: [],
  strapping: { 8: 'boot_mode_aux', 9: 'boot_mode', 25: 'boot_aux' },
  flash: range(15, 21),
  psramQuad: [],
  octalFlash: [],
  octalPsram: [],
  usb: { dm: 26, dp: 27 },
  jtag: { 2: 'MTMS', 3: 'MTDI', 4: 'MTCK', 5: 'MTDO' },
  adc1: seq(range(1, 5)),
  adc2: {},
  touch: {},
  dac: {},
  defaults: { uart0: { tx: 24, rx: 23 } },
  verify: ['valid GPIO list (GPIO6-7 absent on SiP only; GPIO0-27 physical)', 'JTAG pad numbers', 'USB D-/D+ order', 'strapping roles', 'UART0 pins', 'no verified Arduino/MicroPython defaults'],
};

const ESP32_C5: ChipPins = {
  chip: 'ESP32-C5',
  ranges: [[0, 28]],
  inputOnly: [],
  strapping: { 2: 'jtag_or_boot_aux', 3: 'jtag_or_boot_aux', 7: 'boot_aux', 25: 'boot_aux', 26: 'boot_aux', 27: 'boot_mode_aux', 28: 'boot_mode' },
  flash: range(16, 22),
  psramQuad: [],
  octalFlash: [],
  octalPsram: [],
  usb: { dm: 13, dp: 14 },
  jtag: {},
  adc1: seq(range(1, 6)),
  adc2: {},
  touch: {},
  dac: {},
  defaults: { uart0: { tx: 11, rx: 12 } },
  verify: ['MTMS/MTDI GPIO numbers (assumed GPIO2/GPIO3)', 'JTAG pads', 'USB D-/D+ order', 'UART0 pins', 'GPIO16-22 are flash AND PSRAM per ESP-IDF docs', 'no verified Arduino/MicroPython defaults'],
};

const ESP32_P4: ChipPins = {
  chip: 'ESP32-P4',
  ranges: [[0, 54]],
  inputOnly: [],
  strapping: { 34: 'boot_aux', 35: 'boot_mode', 36: 'boot_mode_aux', 37: 'boot_aux', 38: 'boot_aux' },
  flash: [],
  psramQuad: [],
  octalFlash: [],
  octalPsram: [],
  usb: { dm: 24, dp: 25 },
  jtag: {},
  adc1: seq(range(16, 23)),
  adc2: seq(range(49, 54)),
  touch: seq(range(2, 15)),
  dac: {},
  defaults: { uart0: { tx: 37, rx: 38 } },
  verify: ['strapping list (GPIO34-38) and roles of 34/37/38', 'flash/PSRAM use dedicated pads, not GPIOs (not documented per pin)', 'JTAG pads', 'UART0 pins', 'USB D-/D+ order', 'no verified Arduino/MicroPython defaults'],
};

export const CHIP_DATA: Readonly<Record<PinChip, ChipPins>> = {
  ESP32,
  'ESP32-S2': ESP32_S2,
  'ESP32-S3': ESP32_S3,
  'ESP32-C3': ESP32_C3,
  'ESP32-C6': ESP32_C6,
  'ESP32-H2': ESP32_H2,
  'ESP32-C5': ESP32_C5,
  'ESP32-P4': ESP32_P4,
};
