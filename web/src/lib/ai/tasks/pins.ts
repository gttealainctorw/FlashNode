/**
 * Pin handling inside the AI layer: a text scanner that finds GPIO numbers in code, and the injected validator type.
 * The authoritative pin database lives in lib/pins (agent D1); tasks only receive a function with this shape, so they
 * stay testable and the deterministic checks always have the last word.
 */

export type PinLevel = 'ok' | 'warn' | 'error';

export interface PinCheck {
  readonly level: PinLevel;
  /** Short reason in the UI language (strapping pin, flash/PSRAM pin, input-only, USB, ADC2 + Wi-Fi...). */
  readonly message?: string;
}

/** `validatePin(gpio, purpose?)` — injected by the app from lib/pins for the detected chip. */
export type PinValidator = (gpio: number, purpose?: string) => PinCheck;

export interface PinIssue {
  readonly file: string;
  readonly line: number;
  readonly gpio: number;
  readonly level: Exclude<PinLevel, 'ok'>;
  readonly message: string;
}

export interface PinMention {
  /** 1-based line. */
  readonly line: number;
  readonly gpio: number;
  readonly text: string;
}

const PIN_PATTERNS: readonly RegExp[] = [
  /\bGPIO[_ ]?(?:NUM_)?(\d{1,2})\b/gi,
  /\bPin\(\s*(\d{1,2})\b/g, // MicroPython machine.Pin(4, ...)
  /\b(?:pinMode|digitalWrite|digitalRead|analogRead|analogWrite|ledcAttachPin|ledcAttach|touchRead|attachInterrupt|dacWrite)\(\s*(\d{1,2})\b/g,
  /\b(?:sda|scl|tx|rx|mosi|miso|sck|cs|dc|rst|data|clk)\s*=\s*(?:machine\.)?(?:Pin\(\s*)?(\d{1,2})\b/gi,
  /\b[A-Z][A-Z0-9_]*PIN[A-Z0-9_]*\s*(?:=|\s)\s*(\d{1,2})\b/g, // LED_PIN = 2, #define LED_PIN 2
  /\bboard\.IO(\d{1,2})\b/g,
];

/** Every GPIO number mentioned in `text`, with its line. Deduplicated per (line, gpio). Valid range 0..60. */
export function scanPins(text: string): PinMention[] {
  const out: PinMention[] = [];
  const seen = new Set<string>();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((line, idx) => {
    if (/^\s*(#\s*(?!define)|\/\/|\/\*|\*)/.test(line)) return; // comments
    for (const re of PIN_PATTERNS) {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) {
        const gpio = Number(m[1]);
        if (!Number.isInteger(gpio) || gpio < 0 || gpio > 60) continue;
        const key = `${idx}:${gpio}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ line: idx + 1, gpio, text: line.trim().slice(0, 160) });
      }
    }
  });
  return out;
}

export function pinNumbers(text: string): Set<number> {
  return new Set(scanPins(text).map((p) => p.gpio));
}

/** Runs the validator over all pins found in `files`; returns the non-ok ones (used to brief the model). */
export function collectPinIssues(files: readonly { path: string; text: string }[], validate: PinValidator): PinIssue[] {
  const issues: PinIssue[] = [];
  for (const f of files) {
    for (const p of scanPins(f.text)) {
      const r = validate(p.gpio);
      if (r.level !== 'ok') issues.push({ file: f.path, line: p.line, gpio: p.gpio, level: r.level, message: r.message ?? '' });
    }
  }
  return issues;
}
