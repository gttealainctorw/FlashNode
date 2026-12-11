/** Types of the per-chip GPIO knowledge base. Facts come from Espressif docs (see SOURCES.md); unconfirmed ones carry `verify`. */

export type PinChip = 'ESP32' | 'ESP32-S2' | 'ESP32-S3' | 'ESP32-C3' | 'ESP32-C6' | 'ESP32-H2' | 'ESP32-C5' | 'ESP32-P4';

export const PIN_CHIPS: readonly PinChip[] = ['ESP32', 'ESP32-S2', 'ESP32-S3', 'ESP32-C3', 'ESP32-C6', 'ESP32-H2', 'ESP32-C5', 'ESP32-P4'];

export type PinSeverity = 'error' | 'warn' | 'info';

/** Hardware configuration the user (or the detector) knows about; unknown fields are treated conservatively. */
export interface PinContext {
  /** PSRAM on the module: WROVER / S3 R2 (quad) / S3 R8 (octal). Undefined = unknown. */
  psram?: 'none' | 'quad' | 'octal';
  /** Flash type: S3 N32R16V-style modules use octal flash. */
  flash?: 'quad' | 'octal';
  /** The firmware uses Wi-Fi (default true: nearly every project does). */
  wifi?: boolean;
  /** The firmware talks over the native USB port (CDC/JTAG), so D+/D- must stay free. Default true on native-USB chips. */
  nativeUsb?: boolean;
  /** Board id from boards.ts, if known. */
  board?: string;
}

export type AdcUnit = 1 | 2;

export interface DefaultPins {
  readonly i2c?: { readonly sda: number; readonly scl: number; readonly source: string };
  readonly spi?: { readonly sck: number; readonly mosi: number; readonly miso: number; readonly cs: number; readonly source: string };
  readonly uart0: { readonly tx: number; readonly rx: number };
  readonly uart?: readonly { readonly id: number; readonly tx: number; readonly rx: number; readonly source: string }[];
}

export interface ChipPins {
  readonly chip: PinChip;
  /** Valid GPIO numbers as inclusive [from, to] ranges. */
  readonly ranges: readonly (readonly [number, number])[];
  readonly inputOnly: readonly number[];
  /** gpio -> short text key explaining the strapping role. */
  readonly strapping: Readonly<Record<number, string>>;
  /** Pins wired to the SPI flash (SPI0/1); never usable. */
  readonly flash: readonly number[];
  /** Pins that also carry the PSRAM when the module has it (classic ESP32 WROVER). */
  readonly psramQuad: readonly number[];
  /** Pins used by octal flash/PSRAM (ESP32-S3). */
  readonly octalFlash: readonly number[];
  readonly octalPsram: readonly number[];
  /** Native USB (D-/D+), where the chip has it. */
  readonly usb?: { readonly dm: number; readonly dp: number };
  /** gpio -> JTAG signal name. */
  readonly jtag: Readonly<Record<number, string>>;
  /** gpio -> ADC channel. */
  readonly adc1: Readonly<Record<number, number>>;
  readonly adc2: Readonly<Record<number, number>>;
  readonly touch: Readonly<Record<number, number>>;
  readonly dac: Readonly<Record<number, number>>;
  readonly defaults: DefaultPins;
  /** Facts in this entry that could not be confirmed against official docs. */
  readonly verify: readonly string[];
}

export interface PinInfo {
  readonly chip: PinChip;
  readonly gpio: number;
  /** False when the number does not exist on this chip (e.g. GPIO22-25 on ESP32-S3). */
  readonly exists: boolean;
  readonly inputOnly: boolean;
  readonly strapping: string | undefined;
  readonly flash: boolean;
  /** 'quad' | 'octal' when the pin is taken by PSRAM / octal flash in the given context, 'maybe' when it could be. */
  readonly psram: 'quad' | 'octal' | 'maybe' | undefined;
  readonly octalFlash: 'yes' | 'maybe' | undefined;
  readonly usb: 'D-' | 'D+' | undefined;
  readonly jtag: string | undefined;
  readonly uart0: 'TX' | 'RX' | undefined;
  readonly adc: { readonly unit: AdcUnit; readonly channel: number } | undefined;
  readonly touch: number | undefined;
  readonly dac: number | undefined;
  /** Human-readable default roles ("I2C SDA (Arduino)"). */
  readonly defaultRoles: readonly string[];
  readonly verify: boolean;
}

export type PinIssueCode =
  | 'invalid_gpio'
  | 'flash_pin'
  | 'psram_pin'
  | 'psram_maybe'
  | 'octal_flash_pin'
  | 'octal_maybe'
  | 'input_only_output'
  | 'input_only_pullup'
  | 'usb_pin'
  | 'jtag_pin'
  | 'strapping_pin'
  | 'adc2_wifi'
  | 'uart0_console'
  | 'conflict'
  | 'led_board';

export interface PinIssue {
  readonly gpio: number;
  readonly severity: PinSeverity;
  readonly code: PinIssueCode;
  readonly file: string;
  readonly line: number;
  readonly purpose?: string;
  /** Extra data for messages (e.g. the other purpose of a conflict, the strapping role key). */
  readonly params?: Readonly<Record<string, string | number>>;
}

export type PinPurpose =
  | 'output'
  | 'input'
  | 'adc'
  | 'pwm'
  | 'i2c-sda'
  | 'i2c-scl'
  | 'spi-sck'
  | 'spi-mosi'
  | 'spi-miso'
  | 'spi-cs'
  | 'uart-tx'
  | 'uart-rx'
  | 'touch'
  | 'dac'
  | 'led'
  | 'button';

export interface PinSuggestion {
  readonly gpio: number;
  /** Lower is better. */
  readonly rank: number;
  /** True when this is the chip's default pin for the purpose (Arduino/MicroPython). */
  readonly isDefault: boolean;
  readonly notes: readonly string[];
}

export interface BoardInfo {
  readonly id: string;
  readonly name: string;
  readonly chip: PinChip;
  /** Plain user LED (single colour). */
  readonly led?: number;
  readonly ledActiveLow?: boolean;
  /** Addressable RGB LED (WS2812). */
  readonly rgb?: number;
  readonly button?: number;
  readonly notes?: string;
  /** Anything not read from an official Espressif page. */
  readonly verify: boolean;
  readonly source: string;
}
