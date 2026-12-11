/**
 * A small, conservative fallback pin validator, used by the AI UI only when the app does not inject the real one
 * from lib/pins (agent D1). It knows the flash / PSRAM pins and the strapping pins of the common ESP32 families and
 * says nothing about anything it does not know ("ok"), so it can only ever be stricter than silence.
 */
import type { Lang } from '../types';
import type { PinCheck, PinValidator } from './pins';

interface Family {
  readonly flash: readonly number[];
  readonly strapping: readonly number[];
  readonly other?: Readonly<Record<number, string[]>>;
  readonly max: number;
}

const FAMILIES: Readonly<Record<string, Family>> = {
  esp32: { flash: [6, 7, 8, 9, 10, 11], strapping: [0, 2, 5, 12, 15], other: { 34: ['in'], 35: ['in'], 36: ['in'], 39: ['in'] }, max: 39 },
  'esp32-s2': { flash: [26, 27, 28, 29, 30, 31, 32], strapping: [0, 45, 46], max: 46 },
  'esp32-s3': { flash: [26, 27, 28, 29, 30, 31, 32], strapping: [0, 3, 45, 46], other: { 19: ['usb'], 20: ['usb'] }, max: 48 },
  'esp32-c3': { flash: [12, 13, 14, 15, 16, 17], strapping: [2, 8, 9], other: { 18: ['usb'], 19: ['usb'] }, max: 21 },
  'esp32-c6': { flash: [24, 25, 26, 27, 28, 29, 30], strapping: [8, 9, 15], other: { 12: ['usb'], 13: ['usb'] }, max: 30 },
  esp8266: { flash: [6, 7, 8, 9, 10, 11], strapping: [0, 2, 15], max: 16 },
};

function familyOf(chip: string): Family | undefined {
  const c = chip.toLowerCase().replace(/[\s_]/g, '-').replace(/\(.*$/, '').trim();
  const key = Object.keys(FAMILIES)
    .sort((a, b) => b.length - a.length)
    .find((k) => c.startsWith(k.replace('esp32-', 'esp32')) || c.startsWith(k));
  return key ? FAMILIES[key] : undefined;
}

const TEXT = {
  flash: { es: 'Pin de la flash/PSRAM: no lo uses.', en: 'Flash/PSRAM pin: do not use it.' },
  strap: { es: 'Pin de arranque (strapping): puede impedir que la placa inicie.', en: 'Strapping pin: it can stop the board from booting.' },
  in: { es: 'Solo entrada: no sirve como salida.', en: 'Input-only: it cannot drive an output.' },
  usb: { es: 'Lo usa el USB integrado.', en: 'Used by the built-in USB.' },
  range: { es: 'Ese GPIO no existe en este chip.', en: 'That GPIO does not exist on this chip.' },
} as const;

export function basicPinValidator(chip: string | undefined, lang: Lang = 'es'): PinValidator {
  const fam = chip ? familyOf(chip) : undefined;
  return (gpio: number): PinCheck => {
    if (!fam) return gpio < 0 || gpio > 60 ? { level: 'error', message: TEXT.range[lang] } : { level: 'ok' };
    if (gpio < 0 || gpio > fam.max) return { level: 'error', message: TEXT.range[lang] };
    if (fam.flash.includes(gpio)) return { level: 'error', message: TEXT.flash[lang] };
    if (fam.strapping.includes(gpio)) return { level: 'warn', message: TEXT.strap[lang] };
    const o = fam.other?.[gpio];
    if (o?.includes('in')) return { level: 'warn', message: TEXT.in[lang] };
    if (o?.includes('usb')) return { level: 'warn', message: TEXT.usb[lang] };
    return { level: 'ok' };
  };
}
