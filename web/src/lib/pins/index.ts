/**
 * Per-chip GPIO knowledge: lookups, validation of pin usage found in code, alternative suggestions, and
 * small adapters for the AI layer (`pinValidatorFor`) and the board-test panel (`defaultPins`).
 * Data and its provenance: data.ts, boards.ts, SOURCES.md. Anything unconfirmed is flagged `verify`.
 */
import type { PinUse } from '../contracts';
import { canonicalChip } from '../repo/chipNames';
import { boardsFor, findBoard } from './boards';
import { CHIP_DATA } from './data';
import {
  PIN_CHIPS,
  type BoardInfo,
  type ChipPins,
  type PinChip,
  type PinContext,
  type PinInfo,
  type PinIssue,
  type PinIssueCode,
  type PinPurpose,
  type PinSeverity,
  type PinSuggestion,
} from './types';

export * from './types';
export { BOARDS, boardsFor, findBoard } from './boards';

/** "ESP32-S3", "esp32s3", "ESP32-S3 (QFN56)" -> "ESP32-S3"; unsupported chips (C2, ESP8266...) -> undefined. */
export function normalizePinChip(name: string): PinChip | undefined {
  const base = name.split(/[\s(]/)[0] ?? name;
  // Classic ESP32 packages as esptool reports them: ESP32-D0WD-V3, ESP32-D0WDQ6, ESP32-PICO-D4, ESP32-U4WDH, ESP32-S0WD.
  // (Not to be confused with the ESP32-S2/S3 variants: "S0WD" has a digit-0 after S, no variant has that.)
  if (/^esp32-(d0wd|d2wd|pico|u4wd|s0wd)/i.test(base)) return 'ESP32';
  const c = canonicalChip(base);
  return c && (PIN_CHIPS as readonly string[]).includes(c) ? (c as PinChip) : undefined;
}

export function chipPins(chip: string): ChipPins | undefined {
  const c = normalizePinChip(chip);
  return c ? CHIP_DATA[c] : undefined;
}

const inRanges = (d: ChipPins, gpio: number): boolean => d.ranges.some(([a, b]) => gpio >= a && gpio <= b);

/** All valid GPIO numbers of a chip. */
export function allGpios(chip: string): number[] {
  const d = chipPins(chip);
  if (!d) return [];
  const out: number[] = [];
  for (const [a, b] of d.ranges) for (let n = a; n <= b; n++) out.push(n);
  return out;
}

function psramState(d: ChipPins, gpio: number, ctx: PinContext): PinInfo['psram'] {
  if (d.psramQuad.includes(gpio)) {
    if (ctx.psram === 'quad' || ctx.psram === 'octal') return 'quad';
    return ctx.psram === 'none' ? undefined : 'maybe';
  }
  if (d.octalPsram.includes(gpio)) {
    if (ctx.psram === 'octal') return 'octal';
    return ctx.psram === 'none' || ctx.psram === 'quad' ? undefined : 'maybe';
  }
  return undefined;
}

function octalFlashState(d: ChipPins, gpio: number, ctx: PinContext): PinInfo['octalFlash'] {
  if (!d.octalFlash.includes(gpio)) return undefined;
  if (ctx.flash === 'octal') return 'yes';
  // GPIO35-37 are reported through `psram`; 33-34 are only taken by octal flash (or octal PSRAM groups: VERIFY).
  if (d.octalPsram.includes(gpio)) return undefined;
  if (ctx.psram === 'octal') return 'maybe';
  if (ctx.flash === 'quad' && (ctx.psram === 'none' || ctx.psram === 'quad')) return undefined;
  return ctx.flash === undefined ? 'maybe' : undefined;
}

export function pinInfo(chip: string, gpio: number, ctx: PinContext = {}): PinInfo {
  const c = normalizePinChip(chip);
  if (!c) throw new RangeError(`Unsupported chip for pin data: ${chip}`);
  const d = CHIP_DATA[c];
  const exists = Number.isInteger(gpio) && inRanges(d, gpio);
  const adc1 = d.adc1[gpio];
  const adc2 = d.adc2[gpio];
  const roles: string[] = [];
  const df = d.defaults;
  if (df.i2c?.sda === gpio) roles.push(`I2C SDA (${df.i2c.source})`);
  if (df.i2c?.scl === gpio) roles.push(`I2C SCL (${df.i2c.source})`);
  if (df.spi) {
    if (df.spi.sck === gpio) roles.push(`SPI SCK (${df.spi.source})`);
    if (df.spi.mosi === gpio) roles.push(`SPI MOSI (${df.spi.source})`);
    if (df.spi.miso === gpio) roles.push(`SPI MISO (${df.spi.source})`);
    if (df.spi.cs === gpio) roles.push(`SPI CS (${df.spi.source})`);
  }
  for (const u of df.uart ?? []) {
    if (u.tx === gpio) roles.push(`UART${u.id} TX (${u.source})`);
    if (u.rx === gpio) roles.push(`UART${u.id} RX (${u.source})`);
  }
  const board = ctx.board ? findBoard(ctx.board) : undefined;
  if (board && board.chip === c) {
    if (board.led === gpio) roles.push(`LED (${board.name})`);
    if (board.rgb === gpio) roles.push(`RGB LED (${board.name})`);
    if (board.button === gpio) roles.push(`BOOT/button (${board.name})`);
  }
  return {
    chip: c,
    gpio,
    exists,
    inputOnly: d.inputOnly.includes(gpio),
    strapping: d.strapping[gpio],
    flash: d.flash.includes(gpio),
    psram: exists ? psramState(d, gpio, ctx) : undefined,
    octalFlash: exists ? octalFlashState(d, gpio, ctx) : undefined,
    usb: d.usb ? (d.usb.dm === gpio ? 'D-' : d.usb.dp === gpio ? 'D+' : undefined) : undefined,
    jtag: d.jtag[gpio],
    uart0: d.defaults.uart0.tx === gpio ? 'TX' : d.defaults.uart0.rx === gpio ? 'RX' : undefined,
    adc: adc1 !== undefined ? { unit: 1, channel: adc1 } : adc2 !== undefined ? { unit: 2, channel: adc2 } : undefined,
    touch: d.touch[gpio],
    dac: d.dac[gpio],
    defaultRoles: roles,
    verify: d.verify.length > 0 && exists,
  };
}

// ---------------------------------------------------------------------------------------------
// Purpose classification (free text from lib/repo -> what the pin must be able to do)
// ---------------------------------------------------------------------------------------------

type Need = 'output' | 'input' | 'adc' | 'touch' | 'dac' | 'other';

const OUTPUT_RE = /^(out|output|output_open_drain|open_drain|digitalwrite|led|led_pin|ledpin|relay|buzzer|pwm|ledcattachpin|ledcattach|analogwrite|sda|scl|sck|sclk|mosi|cs|ss|tx|dacwrite|servo|dc|rst|reset|backlight|bl)\b/i;
const INPUT_RE = /^(in|input|input_pullup|input_pulldown|digitalread|btn|button|miso|rx|irq|int|echo|touchread|busy)\b/i;
const PULLUP_RE = /pullup|pull_up/i;

function needOf(purpose: string | undefined): Need {
  if (!purpose) return 'other';
  const p = purpose.toLowerCase();
  if (/^(analogread|adc)/.test(p)) return 'adc';
  if (/^touch/.test(p)) return 'touch';
  if (/^dac/.test(p)) return 'dac';
  if (OUTPUT_RE.test(p) || /(led|relay|buzzer|pwm)/.test(p)) return 'output';
  if (INPUT_RE.test(p) || /(btn|button)/.test(p)) return 'input';
  return 'other';
}

const SPECIFIC_ROLES: readonly [RegExp, string][] = [
  [/^sda/i, 'sda'],
  [/^scl/i, 'scl'],
  [/^(sck|sclk)/i, 'sck'],
  [/^mosi/i, 'mosi'],
  [/^miso/i, 'miso'],
  [/^(cs|ss)$/i, 'cs'],
  [/^tx/i, 'tx'],
  [/^rx/i, 'rx'],
  [/led/i, 'led'],
  [/(btn|button)/i, 'button'],
  [/relay/i, 'relay'],
  [/buzzer/i, 'buzzer'],
];

function specificRole(purpose: string | undefined): string | undefined {
  if (!purpose) return undefined;
  for (const [re, role] of SPECIFIC_ROLES) if (re.test(purpose)) return role;
  return undefined;
}

/** Maps the free-text purpose of a detected pin (`led_pin`, `sda`, `analogRead`...) to what suggestAlternatives needs. */
export function pinPurposeFor(purpose: string | undefined): PinPurpose {
  switch (specificRole(purpose)) {
    case 'sda':
      return 'i2c-sda';
    case 'scl':
      return 'i2c-scl';
    case 'sck':
      return 'spi-sck';
    case 'mosi':
      return 'spi-mosi';
    case 'miso':
      return 'spi-miso';
    case 'cs':
      return 'spi-cs';
    case 'tx':
      return 'uart-tx';
    case 'rx':
      return 'uart-rx';
    case 'led':
      return 'led';
    default:
      break;
  }
  switch (needOf(purpose)) {
    case 'adc':
      return 'adc';
    case 'touch':
      return 'touch';
    case 'dac':
      return 'dac';
    case 'input':
      return 'input';
    default:
      return 'output';
  }
}

// ---------------------------------------------------------------------------------------------
// validatePins
// ---------------------------------------------------------------------------------------------

export function validatePins(chip: string, uses: readonly PinUse[], ctx: PinContext = {}): PinIssue[] {
  const c = normalizePinChip(chip);
  if (!c) return [];
  const d = CHIP_DATA[c];
  const issues: PinIssue[] = [];
  const push = (u: PinUse, severity: PinSeverity, code: PinIssueCode, params?: Record<string, string | number>): void => {
    issues.push({ gpio: u.gpio, severity, code, file: u.file, line: u.line, ...(u.purpose ? { purpose: u.purpose } : {}), ...(params ? { params } : {}) });
  };

  for (const u of uses) {
    const info = pinInfo(c, u.gpio, ctx);
    if (!info.exists) {
      push(u, 'error', 'invalid_gpio');
      continue;
    }
    const need = needOf(u.purpose);
    const isUart = /^(tx|rx)|uart|serial/i.test(u.purpose ?? '');
    if (info.flash) push(u, 'error', 'flash_pin');
    if (info.psram === 'quad' || info.psram === 'octal') push(u, 'error', 'psram_pin', { kind: info.psram });
    else if (info.psram === 'maybe') push(u, c === 'ESP32' ? 'info' : 'warn', 'psram_maybe');
    if (info.octalFlash === 'yes') push(u, 'error', 'octal_flash_pin');
    else if (info.octalFlash === 'maybe') push(u, 'info', 'octal_maybe');
    if (info.usb && d.usb && ctx.nativeUsb !== false) push(u, 'warn', 'usb_pin', { signal: info.usb });
    if (info.strapping) push(u, 'warn', 'strapping_pin', { role: info.strapping });
    if (info.jtag) push(u, 'info', 'jtag_pin', { signal: info.jtag });
    if (info.uart0 && !isUart) push(u, 'warn', 'uart0_console', { signal: info.uart0 });
    if (info.inputOnly && need === 'output') push(u, 'error', 'input_only_output');
    else if (info.inputOnly && PULLUP_RE.test(u.purpose ?? '')) push(u, 'warn', 'input_only_pullup');
    if (need === 'adc' && info.adc?.unit === 2 && ctx.wifi !== false) push(u, c === 'ESP32' ? 'warn' : 'info', 'adc2_wifi');
    const board = ctx.board ? findBoard(ctx.board) : undefined;
    if (board && board.chip === c && (board.led === u.gpio || board.rgb === u.gpio) && specificRole(u.purpose) !== 'led') {
      push(u, 'info', 'led_board', { board: board.name });
    }
  }

  // Same GPIO claimed for two different specific roles.
  const byGpio = new Map<number, { role: string; use: PinUse }[]>();
  for (const u of uses) {
    const role = specificRole(u.purpose);
    if (!role) continue;
    const list = byGpio.get(u.gpio) ?? [];
    list.push({ role, use: u });
    byGpio.set(u.gpio, list);
  }
  for (const list of byGpio.values()) {
    const first = list[0]!;
    for (const other of list.slice(1)) {
      if (other.role !== first.role && !(first.role === 'led' && other.role === 'led')) push(other.use, 'warn', 'conflict', { other: first.role, role: other.role });
    }
  }

  const order: Record<PinSeverity, number> = { error: 0, warn: 1, info: 2 };
  return issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || order[a.severity] - order[b.severity]);
}

// ---------------------------------------------------------------------------------------------
// Alternatives
// ---------------------------------------------------------------------------------------------

function defaultFor(d: ChipPins, purpose: PinPurpose): number | undefined {
  const df = d.defaults;
  switch (purpose) {
    case 'i2c-sda':
      return df.i2c?.sda;
    case 'i2c-scl':
      return df.i2c?.scl;
    case 'spi-sck':
      return df.spi?.sck;
    case 'spi-mosi':
      return df.spi?.mosi;
    case 'spi-miso':
      return df.spi?.miso;
    case 'spi-cs':
      return df.spi?.cs;
    case 'uart-tx':
      return df.uart?.[0]?.tx;
    case 'uart-rx':
      return df.uart?.[0]?.rx;
    default:
      return undefined;
  }
}

const OUTPUT_PURPOSES: readonly PinPurpose[] = ['output', 'pwm', 'led', 'i2c-sda', 'i2c-scl', 'spi-sck', 'spi-mosi', 'spi-cs', 'uart-tx'];

export interface SuggestOptions {
  readonly exclude?: readonly number[];
  readonly limit?: number;
}

export function suggestAlternatives(chip: string, purpose: PinPurpose, ctx: PinContext = {}, opts: SuggestOptions = {}): PinSuggestion[] {
  const c = normalizePinChip(chip);
  if (!c) return [];
  const d = CHIP_DATA[c];
  const needsOutput = OUTPUT_PURPOSES.includes(purpose);
  const exclude = new Set(opts.exclude ?? []);
  const out: PinSuggestion[] = [];
  const def = defaultFor(d, purpose);
  const otherDefaults = new Set<number>();
  for (const n of [d.defaults.i2c?.sda, d.defaults.i2c?.scl, d.defaults.spi?.sck, d.defaults.spi?.mosi, d.defaults.spi?.miso, d.defaults.spi?.cs]) if (n !== undefined && n !== def) otherDefaults.add(n);

  for (const gpio of allGpios(c)) {
    if (exclude.has(gpio)) continue;
    const info = pinInfo(c, gpio, ctx);
    if (info.flash || info.psram === 'quad' || info.psram === 'octal' || info.octalFlash === 'yes') continue;
    if (info.usb && ctx.nativeUsb !== false) continue;
    if (info.uart0 && purpose !== 'uart-tx' && purpose !== 'uart-rx') continue;
    if (needsOutput && info.inputOnly) continue;
    if (purpose === 'adc' && !info.adc) continue;
    if (purpose === 'adc' && info.adc?.unit === 2 && c === 'ESP32' && ctx.wifi !== false) continue;
    if (purpose === 'touch' && info.touch === undefined) continue;
    if (purpose === 'dac' && info.dac === undefined) continue;
    const notes: string[] = [];
    let rank = 0;
    if (info.strapping) {
      rank += 10;
      notes.push(`strapping:${info.strapping}`);
    }
    if (info.jtag) {
      rank += 4;
      notes.push(`jtag:${info.jtag}`);
    }
    if (info.psram === 'maybe') {
      rank += 6;
      notes.push('psram_maybe');
    }
    if (info.octalFlash === 'maybe') {
      rank += 4;
      notes.push('octal_maybe');
    }
    if (info.inputOnly) notes.push('input_only');
    if (info.adc?.unit === 2 && purpose !== 'adc') {
      rank += 1;
      notes.push('adc2');
    }
    if (otherDefaults.has(gpio)) {
      rank += 2;
      notes.push('default_of_other');
    }
    const isDefault = def === gpio;
    if (isDefault) rank -= 100;
    out.push({ gpio, rank, isDefault, notes });
  }
  out.sort((a, b) => a.rank - b.rank || a.gpio - b.gpio);
  return out.slice(0, opts.limit ?? 8);
}

// ---------------------------------------------------------------------------------------------
// Messages and adapters
// ---------------------------------------------------------------------------------------------

type Lang = 'es' | 'en';

const STRAP_ES: Record<string, string> = {
  boot_mode: 'selecciona el modo de arranque (a nivel bajo entra en modo de grabación)',
  boot_mode_low: 'debe estar libre o en bajo para entrar en modo de grabación',
  boot_mode_aux: 'influye en el modo de arranque',
  boot_aux: 'se lee al arrancar y puede cambiar el arranque',
  sdio_timing: 'se lee al arrancar (temporización SDIO)',
  flash_voltage: 'se lee al arrancar y fija el voltaje de la flash: un nivel alto equivocado impide arrancar',
  boot_log: 'se lee al arrancar (mensajes de arranque)',
  boot_log_rom: 'se lee al arrancar (mensajes del ROM)',
  jtag_source: 'se lee al arrancar (origen de JTAG)',
  jtag_or_boot_aux: 'se lee al arrancar (JTAG/arranque)',
};
const STRAP_EN: Record<string, string> = {
  boot_mode: 'selects the boot mode (low enters download mode)',
  boot_mode_low: 'must float or be low to enter download mode',
  boot_mode_aux: 'influences the boot mode',
  boot_aux: 'is sampled at boot and can change how the chip starts',
  sdio_timing: 'is sampled at boot (SDIO timing)',
  flash_voltage: 'is sampled at boot and sets the flash voltage: a wrong high level prevents booting',
  boot_log: 'is sampled at boot (boot messages)',
  boot_log_rom: 'is sampled at boot (ROM messages)',
  jtag_source: 'is sampled at boot (JTAG source)',
  jtag_or_boot_aux: 'is sampled at boot (JTAG/boot)',
};

export function describePinIssue(issue: PinIssue, lang: Lang = 'es'): string {
  const g = `GPIO${issue.gpio}`;
  const p = issue.params ?? {};
  const es = lang === 'es';
  switch (issue.code) {
    case 'invalid_gpio':
      return es ? `${g} no existe en este chip.` : `${g} does not exist on this chip.`;
    case 'flash_pin':
      return es ? `${g} está conectado a la memoria flash: no se puede usar.` : `${g} is wired to the flash memory: it cannot be used.`;
    case 'psram_pin':
      return es ? `${g} lo usa la PSRAM de este módulo: no se puede usar.` : `${g} is used by this module's PSRAM: it cannot be used.`;
    case 'psram_maybe':
      return es ? `${g} lo usa la PSRAM si el módulo la tiene (WROVER / versiones R2 y R8).` : `${g} is used by the PSRAM if the module has one (WROVER / R2 and R8 versions).`;
    case 'octal_flash_pin':
      return es ? `${g} lo usa la flash octal: no se puede usar.` : `${g} is used by octal flash: it cannot be used.`;
    case 'octal_maybe':
      return es ? `${g} lo usa la flash o PSRAM octal si el módulo la tiene.` : `${g} is used by octal flash/PSRAM if the module has it.`;
    case 'input_only_output':
      return es ? `${g} solo puede ser entrada, pero el código lo usa como salida.` : `${g} is input-only, but the code uses it as an output.`;
    case 'input_only_pullup':
      return es ? `${g} no tiene resistencia pull-up interna; hace falta una externa.` : `${g} has no internal pull-up; an external one is needed.`;
    case 'usb_pin':
      return es ? `${g} es ${String(p['signal'])} del USB nativo: usarlo desactiva el USB de la placa.` : `${g} is native USB ${String(p['signal'])}: using it disables the board's USB.`;
    case 'jtag_pin':
      return es ? `${g} es ${String(p['signal'])} de JTAG (solo importa si depuras con JTAG).` : `${g} is JTAG ${String(p['signal'])} (only matters when debugging with JTAG).`;
    case 'strapping_pin': {
      const role = String(p['role']);
      return es ? `${g} es un pin de arranque: ${STRAP_ES[role] ?? 'se lee al arrancar'}.` : `${g} is a strapping pin: it ${STRAP_EN[role] ?? 'is sampled at boot'}.`;
    }
    case 'adc2_wifi':
      return es ? `${g} está en ADC2: con Wi-Fi activo las lecturas pueden fallar. Usa un pin de ADC1.` : `${g} is on ADC2: readings can fail while Wi-Fi is active. Use an ADC1 pin.`;
    case 'uart0_console':
      return es ? `${g} es ${String(p['signal'])} de UART0 (consola y grabación).` : `${g} is UART0 ${String(p['signal'])} (console and flashing).`;
    case 'conflict':
      return es ? `${g} se usa a la vez como ${String(p['other'])} y como ${String(p['role'])}.` : `${g} is used both as ${String(p['other'])} and as ${String(p['role'])}.`;
    case 'led_board':
      return es ? `${g} es el LED de la placa (${String(p['board'])}).` : `${g} is the board LED (${String(p['board'])}).`;
  }
}

export interface PinValidatorOptions {
  readonly ctx?: PinContext;
  readonly lang?: Lang;
  /** What the pin will be used for (free text as in PinUse.purpose), improves the verdict. */
  readonly purpose?: string;
}

export type PinVerdict = { readonly level: 'ok' | 'warn' | 'error'; readonly message?: string };

/** Adapter for lib/ai: `(gpio) => {level, message?}`. Unknown chips answer `ok` (the validator has no data). */
export function pinValidatorFor(chip: string, opts: PinValidatorOptions = {}): (gpio: number) => PinVerdict {
  const lang = opts.lang ?? 'es';
  return (gpio: number): PinVerdict => {
    if (!normalizePinChip(chip)) return { level: 'ok' };
    const issues = validatePins(chip, [{ file: '', line: 0, gpio, ...(opts.purpose ? { purpose: opts.purpose } : {}) }], opts.ctx);
    const shown = issues.filter((i) => i.severity !== 'info');
    const level: PinVerdict['level'] = issues.some((i) => i.severity === 'error') ? 'error' : shown.length ? 'warn' : 'ok';
    const relevant = level === 'ok' ? issues : issues.filter((i) => i.severity === (level === 'error' ? 'error' : 'warn'));
    return relevant.length ? { level, message: relevant.map((i) => describePinIssue(i, lang)).join(' ') } : { level };
  };
}

export interface DefaultPins {
  readonly i2c?: { readonly sda: number; readonly scl: number };
  readonly led?: { readonly pin: number; readonly kind: 'gpio' | 'neopixel'; readonly activeLow?: boolean };
  /** Other plausible LED pins when the board revision is unknown (e.g. S3-DevKitC-1 v1.0 = 48, v1.1 = 38). */
  readonly ledAlternatives?: readonly { readonly pin: number; readonly kind: 'gpio' | 'neopixel'; readonly activeLow?: boolean }[];
  /** Why this is a guess: names the facts that are not confirmed for every board of this chip. */
  readonly verify: readonly string[];
}

const GENERIC_LED: Partial<Record<PinChip, NonNullable<DefaultPins['led']>[]>> = {
  ESP32: [{ pin: 2, kind: 'gpio' }],
  'ESP32-S3': [{ pin: 48, kind: 'neopixel' }, { pin: 38, kind: 'neopixel' }],
  'ESP32-C3': [{ pin: 8, kind: 'gpio', activeLow: true }, { pin: 8, kind: 'neopixel' }],
  'ESP32-C6': [{ pin: 8, kind: 'neopixel' }],
  'ESP32-H2': [{ pin: 8, kind: 'neopixel' }],
  'ESP32-C5': [{ pin: 27, kind: 'neopixel' }],
};

/**
 * Default I2C pins and onboard LED for a chip or (better) a known board id. Only boards from boards.ts are
 * stated as fact (BoardInfo.verify tells how well); without a board the LED is a guess and listed in `verify`.
 */
export function defaultPins(chip: string, boardId?: string): DefaultPins {
  const c = normalizePinChip(chip);
  if (!c) return { verify: ['unsupported chip'] };
  const d = CHIP_DATA[c];
  const verify: string[] = [];
  const i2c = d.defaults.i2c ? { sda: d.defaults.i2c.sda, scl: d.defaults.i2c.scl } : undefined;
  if (i2c && d.verify.some((v) => /I2C/.test(v))) verify.push('i2c');
  if (!i2c) verify.push('i2c: no verified default');

  const board = boardId ? findBoard(boardId) : undefined;
  if (board && board.chip === c) {
    const led = board.rgb !== undefined ? { pin: board.rgb, kind: 'neopixel' as const } : board.led !== undefined ? { pin: board.led, kind: 'gpio' as const, ...(board.ledActiveLow ? { activeLow: true } : {}) } : undefined;
    if (board.verify) verify.push(`board ${board.id}`);
    return { ...(i2c ? { i2c } : {}), ...(led ? { led } : {}), verify };
  }
  const guesses = GENERIC_LED[c];
  if (!guesses) {
    verify.push('led: no common default for this chip');
    return { ...(i2c ? { i2c } : {}), verify };
  }
  verify.push('led: guess, depends on the board');
  const [first, ...rest] = guesses as [NonNullable<DefaultPins['led']>, ...NonNullable<DefaultPins['led']>[]];
  return { ...(i2c ? { i2c } : {}), led: first, ...(rest.length ? { ledAlternatives: rest } : {}), verify };
}

export { CHIP_DATA };
export type { BoardInfo };
export { boardsFor as boardsForChip };
