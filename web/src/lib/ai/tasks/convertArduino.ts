/**
 * Task 5 - Convert a simple Arduino sketch to MicroPython (EXPERIMENTAL). A deterministic pre-check classifies the
 * `#include`s (built-in MicroPython equivalent / extra library / unsupported) and refuses sketches that cannot be
 * converted sensibly; the AI result is validated like generated code. Always labelled experimental, never applied
 * automatically.
 */
import { injectionSuspicions, injectionWarning, systemPrompt, untrusted } from '../prompt';
import { S } from '../schema';
import type { JsonSchema } from '../types';
import { clamp01, riskyCodeWarnings, runStructured, safePath, t, type TaskContext, type TaskMeta, type TextFile } from './common';
import { scanPins, type PinCheck, type PinValidator } from './pins';
import { importedModules, libsNeeded, lintPython } from './python';

export type LibStatus = 'builtin' | 'library' | 'unsupported' | 'unknown';

export interface LibMapping {
  readonly status: LibStatus;
  readonly micropython?: string;
  /** `blocking` libraries make the conversion refuse to run. */
  readonly blocking?: boolean;
  readonly note: { readonly es: string; readonly en: string };
}

/** Arduino header -> MicroPython equivalent. Only well-known mappings; anything else is `unknown` (warned, not blocked). */
const LIB_MAP: Readonly<Record<string, LibMapping>> = {
  'Arduino.h': { status: 'builtin', micropython: 'machine, time', note: { es: 'pinMode/digitalWrite → machine.Pin; delay → time.sleep_ms', en: 'pinMode/digitalWrite → machine.Pin; delay → time.sleep_ms' } },
  'WiFi.h': { status: 'builtin', micropython: 'network', note: { es: 'Wi-Fi con network.WLAN', en: 'Wi-Fi with network.WLAN' } },
  'Wire.h': { status: 'builtin', micropython: 'machine.I2C', note: { es: 'I2C con machine.I2C / SoftI2C', en: 'I2C with machine.I2C / SoftI2C' } },
  'SPI.h': { status: 'builtin', micropython: 'machine.SPI', note: { es: 'SPI con machine.SPI', en: 'SPI with machine.SPI' } },
  'Servo.h': { status: 'builtin', micropython: 'machine.PWM', note: { es: 'Servo con PWM a 50 Hz', en: 'Servo with 50 Hz PWM' } },
  'ESP32Servo.h': { status: 'builtin', micropython: 'machine.PWM', note: { es: 'Servo con PWM a 50 Hz', en: 'Servo with 50 Hz PWM' } },
  'DHT.h': { status: 'builtin', micropython: 'dht', note: { es: 'Módulo dht incluido', en: 'Built-in dht module' } },
  'Adafruit_NeoPixel.h': { status: 'builtin', micropython: 'neopixel', note: { es: 'Módulo neopixel incluido', en: 'Built-in neopixel module' } },
  'FastLED.h': { status: 'builtin', micropython: 'neopixel', note: { es: 'Solo LEDs WS2812 básicos con neopixel', en: 'Only basic WS2812 LEDs with neopixel' } },
  'OneWire.h': { status: 'builtin', micropython: 'onewire', note: { es: 'Módulo onewire incluido', en: 'Built-in onewire module' } },
  'DallasTemperature.h': { status: 'builtin', micropython: 'ds18x20', note: { es: 'Módulo ds18x20 incluido', en: 'Built-in ds18x20 module' } },
  'ArduinoJson.h': { status: 'builtin', micropython: 'json', note: { es: 'json incluido', en: 'Built-in json' } },
  'HTTPClient.h': { status: 'library', micropython: 'urequests / requests', note: { es: 'Necesita urequests (suele venir en el firmware)', en: 'Needs urequests (usually in the firmware)' } },
  'WiFiClientSecure.h': { status: 'library', micropython: 'ssl, socket', note: { es: 'HTTPS con ssl; revisa certificados', en: 'HTTPS with ssl; check certificates' } },
  'PubSubClient.h': { status: 'library', micropython: 'umqtt.simple', note: { es: 'MQTT con umqtt.simple', en: 'MQTT with umqtt.simple' } },
  'EEPROM.h': { status: 'builtin', micropython: 'esp32.NVS / archivos', note: { es: 'Usa esp32.NVS o un archivo JSON', en: 'Use esp32.NVS or a JSON file' } },
  'Preferences.h': { status: 'builtin', micropython: 'esp32.NVS', note: { es: 'esp32.NVS', en: 'esp32.NVS' } },
  'LiquidCrystal_I2C.h': { status: 'library', micropython: 'lcd_api / i2c_lcd', note: { es: 'Necesita una librería externa de LCD', en: 'Needs an external LCD library' } },
  'Adafruit_SSD1306.h': { status: 'library', micropython: 'ssd1306', note: { es: 'ssd1306 (de micropython-lib)', en: 'ssd1306 (from micropython-lib)' } },
  'Adafruit_GFX.h': { status: 'library', micropython: 'framebuf', note: { es: 'framebuf cubre lo básico', en: 'framebuf covers the basics' } },
  'NTPClient.h': { status: 'builtin', micropython: 'ntptime', note: { es: 'ntptime incluido', en: 'Built-in ntptime' } },
  'time.h': { status: 'builtin', micropython: 'time', note: { es: 'time', en: 'time' } },
  'Ticker.h': { status: 'builtin', micropython: 'machine.Timer', note: { es: 'machine.Timer', en: 'machine.Timer' } },
  'ESPAsyncWebServer.h': { status: 'unsupported', blocking: true, note: { es: 'Servidor web asíncrono: no tiene equivalente directo (existen microdot o picoweb, pero es otro programa).', en: 'Async web server: no direct equivalent (microdot or picoweb exist but it is a different program).' } },
  'WebServer.h': { status: 'unsupported', blocking: true, note: { es: 'Servidor web de Arduino: sin equivalente directo.', en: 'Arduino web server: no direct equivalent.' } },
  'BluetoothSerial.h': { status: 'unsupported', blocking: true, note: { es: 'Bluetooth clásico no existe en MicroPython.', en: 'Classic Bluetooth does not exist in MicroPython.' } },
  'BLEDevice.h': { status: 'unsupported', blocking: true, note: { es: 'La API BLE de Arduino no se traduce: MicroPython usa el módulo bluetooth.', en: 'The Arduino BLE API does not translate: MicroPython uses the bluetooth module.' } },
  'esp_camera.h': { status: 'unsupported', blocking: true, note: { es: 'La cámara necesita un firmware especial de MicroPython.', en: 'The camera needs a special MicroPython firmware.' } },
  'SD.h': { status: 'library', micropython: 'sdcard', note: { es: 'Tarjeta SD con la librería sdcard', en: 'SD card with the sdcard library' } },
  'esp_now.h': { status: 'builtin', micropython: 'espnow', note: { es: 'Módulo espnow (según firmware)', en: 'espnow module (firmware dependent)' } },
  'freertos/FreeRTOS.h': { status: 'unsupported', blocking: true, note: { es: 'Tareas de FreeRTOS: usa asyncio o _thread, es un rediseño.', en: 'FreeRTOS tasks: use asyncio or _thread, it is a redesign.' } },
  'driver/gpio.h': { status: 'unsupported', blocking: true, note: { es: 'API de ESP-IDF en C: no se traduce.', en: 'ESP-IDF C API: does not translate.' } },
};

export interface IncludeInfo {
  readonly include: string;
  readonly status: LibStatus;
  readonly micropython?: string;
  readonly blocking: boolean;
  readonly note: string;
}

export interface SketchAnalysis {
  readonly includes: readonly IncludeInfo[];
  readonly lines: number;
  readonly hasISR: boolean;
  readonly hasInlineAsm: boolean;
  readonly hasClasses: boolean;
  readonly feasible: boolean;
  /** Why the conversion refuses to run (in the UI language). */
  readonly reasons: readonly string[];
}

const MAX_LINES = 400;

/** Deterministic pre-check: which libraries, how big, anything that cannot be converted. */
export function analyzeSketch(files: readonly TextFile[], lang: 'es' | 'en' = 'es'): SketchAnalysis {
  const src = files.map((f) => f.text).join('\n');
  const includes: IncludeInfo[] = [];
  const seen = new Set<string>();
  for (const m of src.matchAll(/^[ \t]*#\s*include\s*[<"]([^>"\n]+)[>"]/gm)) {
    const inc = m[1]!.trim();
    if (seen.has(inc)) continue;
    seen.add(inc);
    const known = LIB_MAP[inc];
    if (known) includes.push({ include: inc, status: known.status, micropython: known.micropython, blocking: !!known.blocking, note: known.note[lang] });
    else if (/^[a-z0-9_]+\.h$/i.test(inc) && /^(string|math|stdio|stdlib|stdint|stdbool|ctype|limits|stddef)\.h$/.test(inc)) includes.push({ include: inc, status: 'builtin', blocking: false, note: lang === 'es' ? 'Biblioteca estándar de C' : 'C standard library' });
    else includes.push({ include: inc, status: 'unknown', blocking: false, note: lang === 'es' ? 'Librería desconocida: no hay equivalente conocido' : 'Unknown library: no known equivalent' });
  }
  const lines = src.split(/\r?\n/).length;
  const hasISR = /\bIRAM_ATTR\b|\battachInterrupt\s*\(/.test(src);
  const hasInlineAsm = /\b(asm|__asm__)\s*(volatile)?\s*\(/.test(src);
  const hasClasses = /^\s*(class|struct)\s+\w+/m.test(src);
  const reasons: string[] = [];
  for (const i of includes.filter((x) => x.blocking)) reasons.push(`${i.include}: ${i.note}`);
  if (lines > MAX_LINES) reasons.push(t(lang, `El sketch tiene ${lines} líneas; solo se convierten sketches sencillos (hasta ${MAX_LINES}).`, `The sketch has ${lines} lines; only simple sketches are converted (up to ${MAX_LINES}).`));
  if (hasInlineAsm) reasons.push(t(lang, 'Contiene ensamblador en línea.', 'It contains inline assembly.'));
  if (files.length === 0 || src.trim() === '') reasons.push(t(lang, 'No hay código.', 'There is no code.'));
  return { includes, lines, hasISR, hasInlineAsm, hasClasses, feasible: reasons.length === 0, reasons };
}

export const CONVERT_SCHEMA: JsonSchema = S.obj(
  {
    files: S.arr(S.obj({ path: S.str({ maxLength: 120 }), content: S.str({ maxLength: 24000 }) }), { maxItems: 4, minItems: 1 }),
    explanation: S.str({ maxLength: 800 }),
    mapping: S.arr(S.obj({ arduino: S.str({ maxLength: 120 }), micropython: S.str({ maxLength: 160 }) }), { maxItems: 20, description: 'key Arduino constructs and what replaces them' }),
    untranslated: S.arr(S.str({ maxLength: 200 }), { maxItems: 12, description: 'parts that could not be converted; mark them with TODO comments' }),
    pinsUsed: S.arr(S.obj({ gpio: S.int({ minimum: 0, maximum: 60 }), purpose: S.str({ maxLength: 80 }) }, ['gpio']), { maxItems: 24 }),
    confidence: S.num({ minimum: 0, maximum: 1 }),
  },
  ['files', 'explanation', 'mapping', 'untranslated', 'pinsUsed', 'confidence'],
);

export interface ConvertInput {
  /** `.ino` / `.cpp` / `.h` files of the sketch. */
  readonly files: readonly TextFile[];
  readonly chip: string;
  readonly validatePin: PinValidator;
}

export interface ConvertResult {
  /** Always true: the UI must show the "experimental" badge. */
  readonly experimental: true;
  readonly feasible: boolean;
  readonly analysis: SketchAnalysis;
  readonly files: readonly { readonly path: string; readonly content: string }[];
  readonly explanation: string;
  readonly mapping: readonly { readonly arduino: string; readonly micropython: string }[];
  readonly untranslated: readonly string[];
  readonly pinsUsed: readonly { readonly gpio: number; readonly purpose?: string; readonly check: PinCheck }[];
  readonly libsNeeded: readonly string[];
  readonly warnings: readonly string[];
  readonly confidence: number;
  readonly meta?: TaskMeta;
}

export async function convertArduinoToMicroPython(ctx: TaskContext, input: ConvertInput): Promise<ConvertResult> {
  const lang = ctx.lang;
  const analysis = analyzeSketch(input.files, lang);
  const baseWarnings = [t(lang, 'Función experimental: revisa el código con cuidado antes de subirlo.', 'Experimental feature: review the code carefully before uploading.')];
  if (!analysis.feasible) {
    return { experimental: true, feasible: false, analysis, files: [], explanation: analysis.reasons.join(' '), mapping: [], untranslated: [], pinsUsed: [], libsNeeded: [], warnings: [...baseWarnings, ...analysis.reasons, t(lang, 'Para este proyecto usa la app de escritorio o un firmware ya compilado.', 'For this project use the desktop app or prebuilt firmware.')], confidence: 0 };
  }
  const warnings = [...baseWarnings];
  for (const i of analysis.includes.filter((x) => x.status === 'library' || x.status === 'unknown')) warnings.push(`${i.include}: ${i.note}`);
  if (analysis.hasISR) warnings.push(t(lang, 'Usa interrupciones: en MicroPython deben ser muy cortas y sin reservar memoria.', 'It uses interrupts: in MicroPython they must be very short and must not allocate memory.'));

  const rfiles = input.files.map((f) => ({ path: f.path, text: ctx.redactor.redact(f.text) }));
  const env = ctx.newEnv();
  const system = systemPrompt(env, `Convert a simple Arduino (C++) sketch into MicroPython for an ${input.chip}.`, [
    'This is experimental: keep behaviour identical for simple sketches, translate setup()/loop() to top-level setup plus `while True:`, delay(ms) to time.sleep_ms(ms), Serial.println to print().',
    'Use only stock MicroPython modules unless the library table says a library is needed. Where something has no direct equivalent, leave a `# TODO:` comment and list it in "untranslated"; do not invent APIs.',
    'Keep {{PLACEHOLDERS}} for secrets exactly as they are. Pins stay the same unless unsafe; list every GPIO number used in pinsUsed.',
    'The first output file must be main.py.',
  ]);
  const table = analysis.includes.map((i) => `- ${i.include}: ${i.status}${i.micropython ? ` → ${i.micropython}` : ''} (${i.note})`).join('\n') || '(no includes)';
  const user = [`Chip: ${input.chip}`, `Library table (deterministic):\n${table}`, ...rfiles.map((f) => untrusted(env, f.path, f.text))].join('\n\n');
  const call = await runStructured<{ files: { path: string; content: string }[]; explanation: string; mapping: { arduino: string; micropython: string }[]; untranslated: string[]; pinsUsed: { gpio: number; purpose?: string }[]; confidence: number }>(ctx, {
    system,
    user,
    schema: CONVERT_SCHEMA,
    schemaName: 'arduino_to_micropython',
    maxTokens: 12000,
  });
  const raw = call.value;

  const files: { path: string; content: string }[] = [];
  const seen = new Set<string>();
  for (const f of raw.files) {
    const path = safePath(f.path);
    if (!path || !/\.(py|json|txt)$/i.test(path) || seen.has(path)) {
      warnings.push(t(lang, `Archivo descartado por nombre no seguro o repetido: ${f.path}`, `File dropped because of an unsafe or duplicated name: ${f.path}`));
      continue;
    }
    seen.add(path);
    files.push({ path, content: f.content });
  }
  if (!files.some((f) => f.path === 'main.py')) warnings.push(t(lang, 'No hay main.py en el resultado.', 'There is no main.py in the result.'));
  for (const f of files.filter((x) => x.path.endsWith('.py'))) for (const i of lintPython(f.content)) warnings.push(`${f.path}:${i.line}: ${t(lang, i.es, i.en)}`);
  warnings.push(...riskyCodeWarnings(files.map((f) => ({ path: f.path, text: f.content })), lang, input.files));
  for (const f of files) if (ctx.redactor.redact(f.content) !== f.content) warnings.push(t(lang, `${f.path} parece contener una clave o contraseña escrita en el código.`, `${f.path} seems to contain a key or password written in the code.`));
  const unknownPh = ctx.redactor.unknownPlaceholders(files.map((f) => f.content).join('\n'), findKnown(rfiles));
  if (unknownPh.length) warnings.push(t(lang, `Marcadores desconocidos: ${unknownPh.join(', ')}`, `Unknown placeholders: ${unknownPh.join(', ')}`));
  const inj = injectionWarning(lang, rfiles.flatMap((f) => injectionSuspicions(f.text)));
  if (inj) warnings.push(inj);
  if (raw.untranslated.length) warnings.push(t(lang, `${raw.untranslated.length} partes no se pudieron convertir (marcadas con TODO).`, `${raw.untranslated.length} parts could not be converted (marked with TODO).`));

  const pins = new Map<number, string | undefined>();
  for (const p of raw.pinsUsed) pins.set(p.gpio, p.purpose);
  for (const f of files.filter((x) => x.path.endsWith('.py'))) for (const m of scanPins(f.content)) if (!pins.has(m.gpio)) pins.set(m.gpio, undefined);
  const pinsUsed = [...pins.entries()].map(([gpio, purpose]) => ({ gpio, ...(purpose ? { purpose } : {}), check: input.validatePin(gpio, purpose) }));
  for (const p of pinsUsed) {
    if (p.check.level === 'error') warnings.push(`GPIO${p.gpio}: ${p.check.message ?? t(lang, 'no es seguro en este chip', 'not safe on this chip')}`);
    else if (p.check.level === 'warn') warnings.push(`GPIO${p.gpio}: ${p.check.message ?? t(lang, 'usar con cuidado', 'use with care')}`);
  }
  const libs = libsNeeded(importedModules(files.filter((f) => f.path.endsWith('.py')).map((f) => f.content)), files.map((f) => f.path));
  let confidence = Math.min(clamp01(raw.confidence), 0.85); // experimental: never claim near-certainty
  if (raw.untranslated.length) confidence = Math.min(confidence, 0.6);
  if (pinsUsed.some((p) => p.check.level === 'error')) confidence = Math.min(confidence, 0.4);
  return { experimental: true, feasible: true, analysis, files, explanation: raw.explanation, mapping: raw.mapping, untranslated: raw.untranslated, pinsUsed, libsNeeded: libs, warnings: [...new Set(warnings)], confidence, meta: call.meta };
}

/** Placeholders already present in the (redacted) input are legitimate in the output. */
function findKnown(files: readonly TextFile[]): string[] {
  const out = new Set<string>();
  for (const f of files) for (const m of f.text.matchAll(/\{\{[A-Z][A-Z0-9_]*\}\}/g)) out.add(m[0]);
  return [...out];
}
