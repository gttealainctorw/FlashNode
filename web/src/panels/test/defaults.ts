/**
 * Pin defaults for the board test, per chip family. Built on D1's knowledge base (`lib/pins`): the default I2C pins
 * come from `CHIP_DATA[chip].defaults.i2c`, the LED presets from `BOARDS`. Both carry `verify` flags for facts that
 * were not confirmed on an official page; the UI shows them and the user can edit every number.
 *
 * Conservative rules: an unknown chip gets NO pins (the I2C scan and the LED check are skipped, never guessed), and
 * a GPIO LED is never chosen for a chip whose boards disagree.
 */
import { BOARDS, PIN_CHIPS, defaultPins, type BoardInfo, type PinChip } from '../../lib/pins';

export interface LedPreset {
  /** Board id from lib/pins/boards.ts, or `custom` / `none`. */
  readonly id: string;
  readonly name: string;
  readonly pin: number | undefined;
  readonly kind: 'gpio' | 'neopixel';
  readonly activeLow: boolean;
  /** Not confirmed against an official Espressif page (VERIFY). */
  readonly verify: boolean;
}

export interface PinDefaults {
  readonly chip: PinChip | undefined;
  readonly sda: number | undefined;
  readonly scl: number | undefined;
  /** I2C defaults are not confirmed (VERIFY). */
  readonly i2cVerify: boolean;
  readonly presets: readonly LedPreset[];
  /** Preset selected at the start. */
  readonly defaultPreset: string;
}

export const NO_LED: LedPreset = { id: 'none', name: '', pin: undefined, kind: 'gpio', activeLow: false, verify: false };
export const CUSTOM_LED: LedPreset = { id: 'custom', name: '', pin: undefined, kind: 'gpio', activeLow: false, verify: false };

/** "ESP32-S3" (esptool) and "ESP32S3" (`os.uname`) both map to a known chip. */
export function pinChipOf(name: string | undefined): PinChip | undefined {
  if (!name) return undefined;
  const norm = name.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return PIN_CHIPS.find((c) => c.replace(/[^A-Z0-9]/g, '') === norm);
}

function presetOf(b: BoardInfo): LedPreset | undefined {
  if (b.led !== undefined) return { id: b.id, name: b.name, pin: b.led, kind: 'gpio', activeLow: b.ledActiveLow === true, verify: b.verify };
  if (b.rgb !== undefined) return { id: b.id, name: b.name, pin: b.rgb, kind: 'neopixel', activeLow: false, verify: b.verify };
  return undefined;
}

export function pinDefaultsFor(chipName: string | undefined): PinDefaults {
  const chip = pinChipOf(chipName);
  if (!chip) return { chip: undefined, sda: undefined, scl: undefined, i2cVerify: true, presets: [], defaultPreset: NO_LED.id };
  const dp = defaultPins(chip);
  const i2c = dp.i2c;
  const presets = BOARDS.filter((b) => b.chip === chip)
    .map(presetOf)
    .filter((p): p is LedPreset => p !== undefined);
  // The first verified preset wins; otherwise the first one (marked VERIFY in the UI); otherwise no LED check.
  const first = presets.find((p) => !p.verify) ?? presets[0];
  return {
    chip,
    sda: i2c?.sda,
    scl: i2c?.scl,
    i2cVerify: dp.verify.some((v) => /^i2c/i.test(v)),
    presets,
    defaultPreset: first?.id ?? NO_LED.id,
  };
}
