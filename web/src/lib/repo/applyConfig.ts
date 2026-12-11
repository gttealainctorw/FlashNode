/**
 * Local substitution of the values the user typed into the project files, right before they are uploaded.
 * Nothing here leaves the browser: it is the counterpart of the redaction that protects secrets from the AI.
 *
 * Two mechanisms:
 *  1. `{{KEY}}` placeholders (what AI-proposed files use for values that must not travel): `{{KEY}}` plain,
 *     `{{KEY__JSON}}` JSON-escaped, `{{KEY__URL}}` URL-encoded.
 *  2. Detected assignments (`WIFI_SSID = "x"`, `#define WIFI_PASS "x"`, `"ssid": "x"` ...): the literal at the line
 *     where `detectConfigFields` found it is rewritten, keeping quotes, indentation and trailing comments.
 */
import type { ConfigField, RepoFile } from '../contracts';

export interface ConfigTarget extends ConfigField {
  /** Present on fields found in source files (see `DetectedConfig`). */
  readonly line?: number;
  readonly symbol?: string;
  readonly style?: 'python' | 'dict' | 'define' | 'c-const' | 'toml' | 'json';
}

export type ConfigValues = Readonly<Record<string, string | undefined>>;

export interface ApplyResult {
  readonly text: string;
  /** Keys whose placeholder or assignment was replaced. */
  readonly applied: readonly string[];
  /** `{{KEY}}` placeholders left in the text because the user gave no value. */
  readonly unresolved: readonly string[];
}

/** Values must be single-line printable text: they end up inside quoted literals. */
export function isSafeConfigValue(value: string): boolean {
  return value.length <= 512 && !/[\r\n\0]/.test(value) && !value.includes(String.fromCharCode(0x2028)) && !value.includes(String.fromCharCode(0x2029));
}

const quoteCode = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
const quoteJson = (v: string): string => JSON.stringify(v).slice(1, -1);

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `{{KEY}}`, `{{KEY__JSON}}` and `{{KEY__URL}}` -> values. Unknown or empty keys stay as they are and are reported. */
export function fillPlaceholders(text: string, values: ConfigValues): { text: string; applied: string[]; unresolved: string[] } {
  const applied = new Set<string>();
  const unresolved = new Set<string>();
  const out = text.replace(/\{\{([A-Z][A-Z0-9_]*?)(?:__(JSON|URL))?\}\}/g, (whole, key: string, variant: string | undefined) => {
    const v = values[key];
    if (v === undefined || v === '' || !isSafeConfigValue(v)) {
      unresolved.add(key);
      return whole;
    }
    applied.add(key);
    if (variant === 'JSON') return quoteJson(v);
    if (variant === 'URL') return encodeURIComponent(v);
    return v;
  });
  return { text: out, applied: [...applied], unresolved: [...unresolved] };
}

/** Rewrites the literal of one detected assignment. Returns undefined when the line no longer looks as detected. */
export function rewriteAssignment(line: string, field: ConfigTarget, value: string): string | undefined {
  const sym = field.symbol;
  if (!sym || !field.style || !isSafeConfigValue(value)) return undefined;
  const s = escapeRegex(sym);
  const numeric = /^\d{1,6}$/.test(value);

  switch (field.style) {
    case 'python': {
      const m = new RegExp(`^(\\s*${s}\\s*=\\s*)(?:(["'])(.*?)\\2|(\\d{1,6}))(.*)$`).exec(line);
      if (!m) return undefined;
      const q = (m[2] as '"' | "'" | undefined) ?? '"';
      const body = q === "'" ? value.replace(/\\/g, '\\\\').replace(/'/g, "\\'") : quoteCode(value);
      return `${m[1]}${m[4] !== undefined && numeric ? value : `${q}${body}${q}`}${m[5]}`;
    }
    case 'dict': {
      const m = new RegExp(`(["']${s}["']\\s*:\\s*)(["'])(.*?)\\2`).exec(line);
      if (!m) return undefined;
      const q = m[2]!;
      const body = q === "'" ? value.replace(/\\/g, '\\\\').replace(/'/g, "\\'") : quoteCode(value);
      return line.replace(m[0], `${m[1]}${q}${body}${q}`);
    }
    case 'json': {
      const m = new RegExp(`^(\\s*"${s}"\\s*:\\s*)(?:"(.*?)"|(\\d{1,6}))(.*)$`).exec(line);
      if (!m) return undefined;
      return `${m[1]}${m[3] !== undefined && numeric ? value : `"${quoteJson(value)}"`}${m[4]}`;
    }
    case 'toml': {
      const m = new RegExp(`^(\\s*(?:CIRCUITPY_)?${s}\\s*=\\s*)(?:"(.*?)"|(\\d{1,6}))(.*)$`, 'i').exec(line);
      if (!m) return undefined;
      return `${m[1]}${m[3] !== undefined && numeric ? value : `"${quoteCode(value)}"`}${m[4]}`;
    }
    case 'define': {
      const m = new RegExp(`^(\\s*#\\s*define\\s+${s}\\s+)(?:"([^"]*)"|(\\d{1,6}))(.*)$`).exec(line);
      if (!m) return undefined;
      return `${m[1]}${m[3] !== undefined && numeric ? value : `"${quoteCode(value)}"`}${m[4]}`;
    }
    case 'c-const': {
      const m = new RegExp(`^(.*\\b${s}\\b[^=]*=\\s*)"([^"]*)"(\\s*;.*)$`).exec(line);
      if (!m) return undefined;
      return `${m[1]}"${quoteCode(value)}"${m[3]}`;
    }
  }
  return undefined;
}

/** Applies placeholders and detected assignments to the text of one file. */
export function applyConfigToText(path: string, text: string, fields: readonly ConfigTarget[], values: ConfigValues): ApplyResult {
  const applied = new Set<string>();
  let lines: string[] | undefined;
  for (const f of fields) {
    if (f.file !== path || f.line === undefined) continue;
    const v = values[f.key];
    if (v === undefined || v === '') continue;
    lines ??= text.split('\n');
    const idx = f.line - 1;
    const original = lines[idx];
    if (original === undefined) continue;
    const cr = original.endsWith('\r');
    const rewritten = rewriteAssignment(cr ? original.slice(0, -1) : original, f, v);
    if (rewritten === undefined) continue;
    lines[idx] = cr ? rewritten + '\r' : rewritten;
    applied.add(f.key);
  }
  const afterLines = lines ? lines.join('\n') : text;
  const ph = fillPlaceholders(afterLines, values);
  for (const k of ph.applied) applied.add(k);
  return { text: ph.text, applied: [...applied], unresolved: ph.unresolved };
}

export interface MaterializedFile {
  readonly devicePath: string;
  readonly bytes: Uint8Array;
}

export interface MaterializeResult {
  readonly files: MaterializedFile[];
  readonly applied: readonly string[];
  /** Placeholders still present in uploaded files (the board would receive the literal `{{KEY}}`). */
  readonly unresolved: readonly string[];
}

const encoder = new TextEncoder();

/** Loads the planned upload files and substitutes the user's values. Binary files pass through untouched. */
export async function materializeUploads(
  uploads: readonly { readonly devicePath: string; readonly file: RepoFile }[],
  fields: readonly ConfigTarget[],
  values: ConfigValues,
): Promise<MaterializeResult> {
  const files: MaterializedFile[] = [];
  const applied = new Set<string>();
  const unresolved = new Set<string>();
  for (const u of uploads) {
    if (u.file.text !== undefined) {
      const r = applyConfigToText(u.file.path, u.file.text, fields, values);
      for (const k of r.applied) applied.add(k);
      for (const k of r.unresolved) unresolved.add(k);
      files.push({ devicePath: u.devicePath, bytes: encoder.encode(r.text) });
    } else {
      const bytes = u.file.load ? await u.file.load() : new Uint8Array();
      files.push({ devicePath: u.devicePath, bytes });
    }
  }
  return { files, applied: [...applied], unresolved: [...unresolved] };
}
