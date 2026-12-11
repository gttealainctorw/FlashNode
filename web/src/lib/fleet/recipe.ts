/**
 * `.flashnode.json` recipes, schema v1 (`flashnode.recipe/1`).
 *
 * A recipe describes WHAT should be written to a board (a catalog image, a hashed remote file, a GitHub release
 * asset or several parts), which files to upload, whether to ask for Wi-Fi and whether to run the board test.
 * Recipes arrive from links and files, so they are UNTRUSTED input: this module validates them strictly
 * (unknown fields rejected, HTTPS only, SHA-256 mandatory for every remote byte, sizes capped) and produces a
 * plain-language "trust summary" that the confirmation screen shows before anything runs.
 *
 * Everything here is pure (no DOM, no network); the SHA-256 fingerprint uses WebCrypto.
 */
import { SOURCES } from '../catalog';
import { chipByName, CHIPS } from '../chips';
import { sha256Hex } from '../hash';
import { FLASH_SECTOR, formatOffset, parseOffset } from '../offsets';

export const RECIPE_SCHEMA = 'flashnode.recipe/1';

// -------------------------------------------------------------------------------------------------
// Limits
// -------------------------------------------------------------------------------------------------

/** Maximum size of a recipe document, in UTF-8 bytes. */
export const MAX_RECIPE_BYTES = 64 * 1024;
export const MAX_NAME = 80;
export const MAX_AUTHOR = 80;
export const MAX_DESCRIPTION = 500;
export const MAX_NOTES = 2000;
export const MAX_URL = 2048;
export const MAX_PARTS = 16;
export const MAX_FILES = 64;
/** Parts must start inside the first 16 MB of flash (the largest image `lib/image` accepts). */
export const MAX_PART_OFFSET = 16 * 1024 * 1024;
export const MAX_DEVICE_PATH = 255;
export const MAX_PATH_SEGMENT = 100;
export const MAX_PATH_DEPTH = 12;
export const MAX_ISSUES = 50;

// -------------------------------------------------------------------------------------------------
// Types
// -------------------------------------------------------------------------------------------------

export interface RecipeGithubAsset {
  readonly owner: string;
  readonly repo: string;
  readonly tag: string;
  readonly asset: string;
}

export interface RecipePart {
  readonly offset: number;
  readonly url: string;
  readonly sha256: string;
}

export type RecipeFirmware =
  | { readonly catalog: string }
  | { readonly url: string; readonly sha256: string }
  | { readonly github: RecipeGithubAsset; readonly sha256: string }
  | { readonly parts: readonly RecipePart[] };

export interface RecipeFile {
  /** Absolute POSIX path on the board, e.g. `/main.py`. */
  readonly devicePath: string;
  readonly url: string;
  readonly sha256: string;
}

export interface RecipeTest {
  readonly enabled: boolean;
  readonly i2c?: { readonly sda: number; readonly scl: number };
  readonly led?: number;
}

export type RecipeWifi = 'ask' | 'none';

/** A validated, normalised recipe. Optional fields at their default value are omitted. */
export interface Recipe {
  readonly schema: typeof RECIPE_SCHEMA;
  readonly name: string;
  readonly description?: string;
  readonly author?: string;
  readonly firmware: RecipeFirmware;
  /** Allowed chips (exact esptool names, sorted). Absent = any chip the firmware accepts. */
  readonly chips?: readonly string[];
  /** Erase the whole flash before writing. Absent = false. */
  readonly erase?: boolean;
  /** MicroPython file uploads (sorted by `devicePath`). */
  readonly files?: readonly RecipeFile[];
  /** Absent = `none`. */
  readonly wifi?: RecipeWifi;
  readonly test?: RecipeTest;
  readonly notes?: string;
}

export const RECIPE_ERROR_CODES = [
  'json',
  'too_large',
  'type',
  'required',
  'unknown_field',
  'schema',
  'too_long',
  'too_short',
  'too_many',
  'bad_text',
  'bad_url',
  'not_https',
  'bad_host',
  'bad_sha256',
  'bad_offset',
  'offset_unaligned',
  'offset_range',
  'bad_path',
  'bad_value',
  'bad_enum',
  'one_of',
  'not_allowed',
  'duplicate',
  'unknown_chip',
  'unknown_catalog',
  'catalog_chip_conflict',
] as const;
export type RecipeErrorCode = (typeof RECIPE_ERROR_CODES)[number];

export interface RecipeIssue {
  /** Dotted path with array indexes, e.g. `firmware.parts[1].offset`; empty for the whole document. */
  readonly path: string;
  readonly code: RecipeErrorCode;
  readonly params?: Readonly<Record<string, string | number>>;
}

export type RecipeParseResult =
  | { readonly ok: true; readonly recipe: Recipe }
  | { readonly ok: false; readonly issues: readonly RecipeIssue[] };

export interface RecipeValidationOptions {
  /**
   * Known catalog ids. Defaults to the ids of `firmware.sources.json`. Pass `null` to skip the existence check
   * (only the id's shape is validated).
   */
  readonly catalogIds?: readonly string[] | null;
}

// -------------------------------------------------------------------------------------------------
// Primitive validators (exported: share.ts reuses the URL one)
// -------------------------------------------------------------------------------------------------

const HEX64 = /^[0-9a-f]{64}$/i;
const CATALOG_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const GH_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const GH_REPO = /^[A-Za-z0-9._-]{1,100}$/;
const GH_TAG = /^[A-Za-z0-9._+\-/]{1,100}$/;
const GH_ASSET = /^[A-Za-z0-9._+\- ()]{1,200}$/;
const PATH_SEGMENT = /^[A-Za-z0-9._\- ]+$/;
/** Control characters, bidi overrides and zero-width characters: never legitimate in a recipe's text. */
// eslint-disable-next-line no-control-regex
const BAD_TEXT_SINGLE = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/;
// eslint-disable-next-line no-control-regex
const BAD_TEXT_MULTI = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F​-‏‪-‮⁠-⁤⁦-⁩﻿]/;

export type UrlCheck = { readonly ok: true; readonly url: string; readonly host: string } | { readonly ok: false; readonly code: 'bad_url' | 'not_https' | 'bad_host' | 'too_long' };

/**
 * Accepts only plain `https://host/...` URLs: no credentials, no custom port, no IP literals, no `localhost` or
 * single-label/intranet hosts. Returns the normalised `href`.
 */
export function checkHttpsUrl(value: string): UrlCheck {
  if (value.length > MAX_URL) return { ok: false, code: 'too_long' };
  if (/[\s\u0000-\u001F\u007F]/.test(value)) return { ok: false, code: 'bad_url' };
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return { ok: false, code: 'bad_url' };
  }
  if (u.protocol !== 'https:') return { ok: false, code: 'not_https' };
  if (u.username !== '' || u.password !== '' || u.port !== '') return { ok: false, code: 'bad_host' };
  const host = u.hostname.toLowerCase();
  if (host === '' || host.startsWith('[') || /^[0-9.]+$/.test(host)) return { ok: false, code: 'bad_host' };
  if (!host.includes('.') || host === 'localhost' || /\.(localhost|local|internal|lan|home\.arpa|invalid)$/.test(host)) {
    return { ok: false, code: 'bad_host' };
  }
  return { ok: true, url: u.href, host };
}

/** Normalises and validates a POSIX absolute device path; returns the problem or the cleaned path. */
export function checkDevicePath(path: string): { readonly ok: true; readonly path: string } | { readonly ok: false } {
  if (path.length < 2 || path.length > MAX_DEVICE_PATH || !path.startsWith('/') || path.endsWith('/')) return { ok: false };
  const segments = path.slice(1).split('/');
  if (segments.length > MAX_PATH_DEPTH) return { ok: false };
  for (const s of segments) {
    if (s === '' || s === '.' || s === '..' || s.length > MAX_PATH_SEGMENT) return { ok: false };
    if (!PATH_SEGMENT.test(s) || s.startsWith(' ') || s.endsWith(' ')) return { ok: false };
  }
  return { ok: true, path };
}

/** Direct download URL of a GitHub release asset (what `functions/api/gh` accepts). */
export function githubAssetUrl(g: RecipeGithubAsset): string {
  const tag = g.tag.split('/').map(encodeURIComponent).join('/');
  return `https://github.com/${g.owner}/${g.repo}/releases/download/${tag}/${encodeURIComponent(g.asset)}`;
}

// -------------------------------------------------------------------------------------------------
// Validator
// -------------------------------------------------------------------------------------------------

type Json = Record<string, unknown>;

class Collector {
  readonly issues: RecipeIssue[] = [];
  add(path: string, code: RecipeErrorCode, params?: Record<string, string | number>): void {
    if (this.issues.length < MAX_ISSUES) this.issues.push(params ? { path, code, params } : { path, code });
  }
}

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const join = (base: string, key: string): string => (base === '' ? key : `${base}.${key}`);

function checkKeys(obj: Json, allowed: readonly string[], path: string, c: Collector): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) c.add(join(path, key), 'unknown_field');
  }
}

interface StrOpts {
  readonly max: number;
  readonly min?: number;
  readonly multiline?: boolean;
}

/** Reads an optional/required string; undefined when missing or invalid (the problem is recorded). */
function readString(obj: Json, key: string, path: string, c: Collector, required: boolean, o: StrOpts): string | undefined {
  const p = join(path, key);
  const v = obj[key];
  if (v === undefined) {
    if (required) c.add(p, 'required');
    return undefined;
  }
  if (typeof v !== 'string') {
    c.add(p, 'type', { expected: 'string' });
    return undefined;
  }
  const text = o.multiline ? v.replace(/\r\n?/g, '\n') : v;
  if ((o.multiline ? BAD_TEXT_MULTI : BAD_TEXT_SINGLE).test(text)) {
    c.add(p, 'bad_text');
    return undefined;
  }
  const trimmed = text.trim();
  if (trimmed.length < (o.min ?? (required ? 1 : 0))) {
    c.add(p, 'too_short', { min: o.min ?? 1 });
    return undefined;
  }
  if (trimmed.length > o.max) {
    c.add(p, 'too_long', { max: o.max });
    return undefined;
  }
  return trimmed;
}

function readSha(obj: Json, key: string, path: string, c: Collector): string | undefined {
  const p = join(path, key);
  const v = obj[key];
  if (v === undefined) {
    c.add(p, 'required');
    return undefined;
  }
  if (typeof v !== 'string' || !HEX64.test(v)) {
    c.add(p, 'bad_sha256');
    return undefined;
  }
  return v.toLowerCase();
}

function readUrl(obj: Json, key: string, path: string, c: Collector): string | undefined {
  const p = join(path, key);
  const v = obj[key];
  if (v === undefined) {
    c.add(p, 'required');
    return undefined;
  }
  if (typeof v !== 'string') {
    c.add(p, 'type', { expected: 'string' });
    return undefined;
  }
  const r = checkHttpsUrl(v.trim());
  if (!r.ok) {
    c.add(p, r.code === 'too_long' ? 'too_long' : r.code, r.code === 'too_long' ? { max: MAX_URL } : undefined);
    return undefined;
  }
  return r.url;
}

function readPin(obj: Json, key: string, path: string, c: Collector): number | undefined {
  const p = join(path, key);
  const v = obj[key];
  if (v === undefined) {
    c.add(p, 'required');
    return undefined;
  }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 63) {
    c.add(p, 'bad_value', { min: 0, max: 63 });
    return undefined;
  }
  return v;
}

function readPart(raw: unknown, path: string, c: Collector): RecipePart | undefined {
  if (!isObject(raw)) {
    c.add(path, 'type', { expected: 'object' });
    return undefined;
  }
  checkKeys(raw, ['offset', 'url', 'sha256'], path, c);
  const rawOffset = raw['offset'];
  let offset: number | undefined;
  if (rawOffset === undefined) {
    c.add(join(path, 'offset'), 'required');
  } else if (typeof rawOffset === 'number' && Number.isSafeInteger(rawOffset) && rawOffset >= 0) {
    offset = rawOffset;
  } else if (typeof rawOffset === 'string') {
    const parsed = parseOffset(rawOffset);
    if (parsed.ok) offset = parsed.value;
    else c.add(join(path, 'offset'), 'bad_offset');
  } else {
    c.add(join(path, 'offset'), 'bad_offset');
  }
  if (offset !== undefined) {
    if (offset % FLASH_SECTOR !== 0) {
      c.add(join(path, 'offset'), 'offset_unaligned', { align: FLASH_SECTOR });
      offset = undefined;
    } else if (offset >= MAX_PART_OFFSET) {
      c.add(join(path, 'offset'), 'offset_range', { max: MAX_PART_OFFSET });
      offset = undefined;
    }
  }
  const url = readUrl(raw, 'url', path, c);
  const sha256 = readSha(raw, 'sha256', path, c);
  return offset !== undefined && url !== undefined && sha256 !== undefined ? { offset, url, sha256 } : undefined;
}

function readGithub(raw: unknown, path: string, c: Collector): RecipeGithubAsset | undefined {
  if (!isObject(raw)) {
    c.add(path, 'type', { expected: 'object' });
    return undefined;
  }
  checkKeys(raw, ['owner', 'repo', 'tag', 'asset'], path, c);
  const field = (key: string, re: RegExp, extra?: (v: string) => boolean): string | undefined => {
    const v = raw[key];
    if (v === undefined) {
      c.add(join(path, key), 'required');
      return undefined;
    }
    if (typeof v !== 'string' || !re.test(v) || v.includes('..') || (extra !== undefined && !extra(v))) {
      c.add(join(path, key), 'bad_value');
      return undefined;
    }
    return v;
  };
  const owner = field('owner', GH_OWNER, (v) => !v.endsWith('-'));
  const repo = field('repo', GH_REPO, (v) => v !== '.' && v !== '..');
  const tag = field('tag', GH_TAG, (v) => !v.startsWith('/') && !v.endsWith('/') && !v.includes('//'));
  const asset = field('asset', GH_ASSET, (v) => v.trim() === v);
  return owner && repo && tag && asset ? { owner, repo, tag, asset } : undefined;
}

function readFirmware(raw: unknown, c: Collector, catalogIds: readonly string[] | null, chips: readonly string[] | undefined): RecipeFirmware | undefined {
  const path = 'firmware';
  if (raw === undefined) {
    c.add(path, 'required');
    return undefined;
  }
  if (!isObject(raw)) {
    c.add(path, 'type', { expected: 'object' });
    return undefined;
  }
  checkKeys(raw, ['catalog', 'url', 'github', 'parts', 'sha256'], path, c);
  const selectors = ['catalog', 'url', 'github', 'parts'].filter((k) => raw[k] !== undefined);
  if (selectors.length !== 1) {
    c.add(path, 'one_of', { options: 'catalog, url, github, parts' });
    return undefined;
  }
  const kind = selectors[0]!;

  if (kind === 'catalog') {
    if (raw['sha256'] !== undefined) c.add('firmware.sha256', 'not_allowed');
    const id = raw['catalog'];
    if (typeof id !== 'string' || !CATALOG_ID.test(id)) {
      c.add('firmware.catalog', 'bad_value');
      return undefined;
    }
    if (catalogIds !== null && !catalogIds.includes(id)) {
      c.add('firmware.catalog', 'unknown_catalog', { id });
      return undefined;
    }
    if (chips && catalogIds !== null) {
      const entry = SOURCES.find((s) => s.id === id);
      if (entry && !chips.includes(entry.chip)) c.add('firmware.catalog', 'catalog_chip_conflict', { chip: entry.chip });
    }
    return { catalog: id };
  }

  if (kind === 'url') {
    const url = readUrl(raw, 'url', path, c);
    const sha256 = readSha(raw, 'sha256', path, c);
    return url !== undefined && sha256 !== undefined ? { url, sha256 } : undefined;
  }

  if (kind === 'github') {
    const github = readGithub(raw['github'], 'firmware.github', c);
    const sha256 = readSha(raw, 'sha256', path, c);
    return github !== undefined && sha256 !== undefined ? { github, sha256 } : undefined;
  }

  // parts
  if (raw['sha256'] !== undefined) c.add('firmware.sha256', 'not_allowed');
  const list = raw['parts'];
  if (!Array.isArray(list)) {
    c.add('firmware.parts', 'type', { expected: 'array' });
    return undefined;
  }
  if (list.length === 0) {
    c.add('firmware.parts', 'too_short', { min: 1 });
    return undefined;
  }
  if (list.length > MAX_PARTS) {
    c.add('firmware.parts', 'too_many', { max: MAX_PARTS });
    return undefined;
  }
  const parts: RecipePart[] = [];
  let valid = true;
  list.forEach((item, i) => {
    const part = readPart(item, `firmware.parts[${i}]`, c);
    if (part) parts.push(part);
    else valid = false;
  });
  const seen = new Set<number>();
  for (let i = 0; i < parts.length; i++) {
    const offset = parts[i]!.offset;
    if (seen.has(offset)) {
      c.add('firmware.parts', 'duplicate', { offset: formatOffset(offset) });
      valid = false;
    }
    seen.add(offset);
  }
  return valid ? { parts: [...parts].sort((a, b) => a.offset - b.offset) } : undefined;
}

function readFiles(raw: unknown, c: Collector): RecipeFile[] | undefined {
  if (!Array.isArray(raw)) {
    c.add('files', 'type', { expected: 'array' });
    return undefined;
  }
  if (raw.length > MAX_FILES) {
    c.add('files', 'too_many', { max: MAX_FILES });
    return undefined;
  }
  const files: RecipeFile[] = [];
  const seen = new Set<string>();
  raw.forEach((item, i) => {
    const path = `files[${i}]`;
    if (!isObject(item)) {
      c.add(path, 'type', { expected: 'object' });
      return;
    }
    checkKeys(item, ['devicePath', 'url', 'sha256'], path, c);
    let devicePath: string | undefined;
    const dp = item['devicePath'];
    if (dp === undefined) c.add(join(path, 'devicePath'), 'required');
    else if (typeof dp !== 'string') c.add(join(path, 'devicePath'), 'type', { expected: 'string' });
    else {
      const r = checkDevicePath(dp);
      if (r.ok) devicePath = r.path;
      else c.add(join(path, 'devicePath'), 'bad_path');
    }
    const url = readUrl(item, 'url', path, c);
    const sha256 = readSha(item, 'sha256', path, c);
    if (devicePath !== undefined) {
      if (seen.has(devicePath)) c.add(join(path, 'devicePath'), 'duplicate', { path: devicePath });
      seen.add(devicePath);
    }
    if (devicePath !== undefined && url !== undefined && sha256 !== undefined) files.push({ devicePath, url, sha256 });
  });
  return files.sort((a, b) => (a.devicePath < b.devicePath ? -1 : a.devicePath > b.devicePath ? 1 : 0));
}

function readTest(raw: unknown, c: Collector): RecipeTest | undefined {
  if (!isObject(raw)) {
    c.add('test', 'type', { expected: 'object' });
    return undefined;
  }
  checkKeys(raw, ['enabled', 'i2c', 'led'], 'test', c);
  const enabled = raw['enabled'];
  if (typeof enabled !== 'boolean') {
    c.add('test.enabled', enabled === undefined ? 'required' : 'type', enabled === undefined ? undefined : { expected: 'boolean' });
    return undefined;
  }
  let i2c: { sda: number; scl: number } | undefined;
  if (raw['i2c'] !== undefined) {
    const o = raw['i2c'];
    if (!isObject(o)) c.add('test.i2c', 'type', { expected: 'object' });
    else {
      checkKeys(o, ['sda', 'scl'], 'test.i2c', c);
      const sda = readPin(o, 'sda', 'test.i2c', c);
      const scl = readPin(o, 'scl', 'test.i2c', c);
      if (sda !== undefined && scl !== undefined) {
        if (sda === scl) c.add('test.i2c', 'bad_value');
        else i2c = { sda, scl };
      }
    }
  }
  let led: number | undefined;
  if (raw['led'] !== undefined) led = readPin(raw, 'led', 'test', c);
  return { enabled, ...(i2c ? { i2c } : {}), ...(led !== undefined ? { led } : {}) };
}

/**
 * Validates an untrusted value as a recipe. Collects up to {@link MAX_ISSUES} problems (not just the first) so
 * the editor can underline every wrong field, and returns a normalised copy (trimmed text, lowercase hashes,
 * normalised URLs, parts sorted by offset, files sorted by path, default values omitted).
 */
export function validateRecipe(input: unknown, options: RecipeValidationOptions = {}): RecipeParseResult {
  const c = new Collector();
  if (!isObject(input)) {
    c.add('', 'type', { expected: 'object' });
    return { ok: false, issues: c.issues };
  }
  checkKeys(input, ['schema', 'name', 'description', 'author', 'firmware', 'chips', 'erase', 'files', 'wifi', 'test', 'notes'], '', c);

  if (input['schema'] !== RECIPE_SCHEMA) c.add('schema', input['schema'] === undefined ? 'required' : 'schema', { expected: RECIPE_SCHEMA });

  const name = readString(input, 'name', '', c, true, { max: MAX_NAME });
  const description = readString(input, 'description', '', c, false, { max: MAX_DESCRIPTION, multiline: true });
  const author = readString(input, 'author', '', c, false, { max: MAX_AUTHOR });
  const notes = readString(input, 'notes', '', c, false, { max: MAX_NOTES, multiline: true });

  let chips: string[] | undefined;
  if (input['chips'] !== undefined) {
    const raw = input['chips'];
    if (!Array.isArray(raw)) c.add('chips', 'type', { expected: 'array' });
    else if (raw.length === 0) c.add('chips', 'too_short', { min: 1 });
    else if (raw.length > CHIPS.length) c.add('chips', 'too_many', { max: CHIPS.length });
    else {
      const list: string[] = [];
      raw.forEach((v, i) => {
        if (typeof v !== 'string') c.add(`chips[${i}]`, 'type', { expected: 'string' });
        else if (!chipByName(v)) c.add(`chips[${i}]`, 'unknown_chip', { chip: v.slice(0, 40) });
        else if (list.includes(v)) c.add(`chips[${i}]`, 'duplicate', { chip: v });
        else list.push(v);
      });
      if (list.length === raw.length) chips = list.sort();
    }
  }

  let erase: boolean | undefined;
  if (input['erase'] !== undefined) {
    if (typeof input['erase'] === 'boolean') erase = input['erase'];
    else c.add('erase', 'type', { expected: 'boolean' });
  }

  let wifi: RecipeWifi | undefined;
  if (input['wifi'] !== undefined) {
    if (input['wifi'] === 'ask' || input['wifi'] === 'none') wifi = input['wifi'];
    else c.add('wifi', 'bad_enum', { options: 'ask, none' });
  }

  const catalogIds = options.catalogIds === undefined ? SOURCES.map((s) => s.id) : options.catalogIds;
  const firmware = readFirmware(input['firmware'], c, catalogIds, chips);
  const files = input['files'] !== undefined ? readFiles(input['files'], c) : undefined;
  const test = input['test'] !== undefined ? readTest(input['test'], c) : undefined;

  if (c.issues.length > 0 || name === undefined || firmware === undefined) {
    return { ok: false, issues: c.issues.length > 0 ? c.issues : [{ path: '', code: 'schema' }] };
  }

  const recipe: Recipe = {
    schema: RECIPE_SCHEMA,
    name,
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    firmware,
    ...(chips ? { chips } : {}),
    ...(erase ? { erase: true } : {}),
    ...(files && files.length > 0 ? { files } : {}),
    ...(wifi === 'ask' ? { wifi: 'ask' as const } : {}),
    ...(test && (test.enabled || test.i2c || test.led !== undefined) ? { test } : {}),
    ...(notes ? { notes } : {}),
  };
  return { ok: true, recipe };
}

/** Parses recipe text (JSON). Enforces {@link MAX_RECIPE_BYTES} before parsing and strips a UTF-8 BOM. */
export function parseRecipeText(text: string, options: RecipeValidationOptions = {}): RecipeParseResult {
  if (typeof text !== 'string') return { ok: false, issues: [{ path: '', code: 'type', params: { expected: 'string' } }] };
  // UTF-8 length >= UTF-16 length, so only encode when the cheap check cannot decide.
  const bytes = text.length * 3 <= MAX_RECIPE_BYTES ? 0 : new TextEncoder().encode(text).length;
  if (bytes > MAX_RECIPE_BYTES) return { ok: false, issues: [{ path: '', code: 'too_large', params: { max: MAX_RECIPE_BYTES } }] };
  let data: unknown;
  try {
    data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, issues: [{ path: '', code: 'json' }] };
  }
  return validateRecipe(data, options);
}

/** A minimal valid recipe (catalog-free: a hashed URL) used as the starting point of the visual editor. */
export function emptyRecipe(): Recipe {
  return {
    schema: RECIPE_SCHEMA,
    name: '',
    firmware: { url: 'https://example.com/firmware.bin', sha256: '0'.repeat(64) },
  };
}

// -------------------------------------------------------------------------------------------------
// Serialisation + fingerprint
// -------------------------------------------------------------------------------------------------

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isObject(value)) {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Canonical JSON of a (validated) recipe: compact, keys sorted, defaults omitted, parts/files/chips in their
 * normalised order, offsets as numbers. Two recipes that do the same thing have the same canonical JSON.
 */
export function canonicalJson(recipe: Recipe): string {
  const parsed = validateRecipe(recipe, { catalogIds: null });
  const normal = parsed.ok ? parsed.recipe : recipe;
  return stableStringify(normal);
}

/** SHA-256 (lowercase hex) of the canonical JSON: users compare it to be sure two recipes are identical. */
export async function recipeFingerprint(recipe: Recipe): Promise<string> {
  return sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));
}

/** `a1b2 c3d4 e5f6 0718`: the first 16 hex digits in groups of 4, for display and for comparing aloud. */
export function shortFingerprint(hex: string): string {
  return (hex.slice(0, 16).match(/.{1,4}/g) ?? []).join(' ');
}

/** Human-editable `.flashnode.json` text: 2-space indent, readable key order, hex offsets. */
export function serializeRecipe(recipe: Recipe): string {
  const fw = recipe.firmware;
  let firmware: unknown;
  if ('parts' in fw) firmware = { parts: fw.parts.map((p) => ({ offset: formatOffset(p.offset), url: p.url, sha256: p.sha256 })) };
  else firmware = fw;
  const doc: Record<string, unknown> = {
    schema: recipe.schema,
    name: recipe.name,
    description: recipe.description,
    author: recipe.author,
    firmware,
    chips: recipe.chips,
    erase: recipe.erase,
    files: recipe.files,
    wifi: recipe.wifi,
    test: recipe.test,
    notes: recipe.notes,
  };
  return JSON.stringify(doc, null, 2) + '\n';
}

// -------------------------------------------------------------------------------------------------
// Trust summary
// -------------------------------------------------------------------------------------------------

export const TRUST_KEYS = [
  'fleet.trust.about',
  'fleet.trust.fw.catalog',
  'fleet.trust.fw.url',
  'fleet.trust.fw.github',
  'fleet.trust.fw.parts',
  'fleet.trust.fw.part',
  'fleet.trust.erase',
  'fleet.trust.noErase',
  'fleet.trust.files',
  'fleet.trust.file',
  'fleet.trust.file.autorun',
  'fleet.trust.wifi',
  'fleet.trust.test',
  'fleet.trust.chips',
  'fleet.trust.chips.any',
  'fleet.trust.hosts',
  'fleet.trust.notes',
] as const;
export type TrustKey = (typeof TRUST_KEYS)[number];

export type TrustLevel = 'info' | 'caution' | 'danger';

export interface TrustItem {
  /** Stable id for list keys, e.g. `file:/main.py`. */
  readonly id: string;
  /** i18n key (Spanish and English texts live in the i18n files). */
  readonly key: TrustKey;
  /** Values for the `{placeholders}` of the message; all primitives. */
  readonly params: Readonly<Record<string, string | number>>;
  readonly level: TrustLevel;
}

export interface TrustSummary {
  readonly items: readonly TrustItem[];
  /** Every external host the recipe makes the browser contact, sorted. Empty for catalog-only recipes. */
  readonly hosts: readonly string[];
  /** `low`: bundled firmware only; `medium`: remote downloads; `high`: erase, boot scripts or Wi-Fi credentials. */
  readonly risk: 'low' | 'medium' | 'high';
}

/** Files MicroPython runs by itself on every boot. */
const AUTORUN_FILES = new Set(['/boot.py', '/main.py']);

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return '?';
  }
};

const shortSha = (sha: string): string => `${sha.slice(0, 8)}…${sha.slice(-4)}`;

/**
 * Everything the recipe will do, in plain structured form for the confirmation screen. The UI must show all
 * items (not only the warnings) and require an explicit confirmation: recipes opened from a link never run on
 * their own.
 */
export function buildTrustSummary(recipe: Recipe): TrustSummary {
  const items: TrustItem[] = [];
  const hosts = new Set<string>();
  const add = (id: string, key: TrustKey, level: TrustLevel, params: Record<string, string | number> = {}): void => {
    items.push({ id, key, params, level });
  };

  add('about', 'fleet.trust.about', 'info', { name: recipe.name, author: recipe.author ?? '' });

  const fw = recipe.firmware;
  let risk: TrustSummary['risk'] = 'low';
  if ('catalog' in fw) {
    const entry = SOURCES.find((s) => s.id === fw.catalog);
    add('fw', 'fleet.trust.fw.catalog', 'info', { id: fw.catalog, label: entry?.label ?? fw.catalog, chip: entry?.chip ?? '' });
  } else if ('url' in fw) {
    hosts.add(hostOf(fw.url));
    risk = 'medium';
    add('fw', 'fleet.trust.fw.url', 'caution', { url: fw.url, host: hostOf(fw.url), sha256: fw.sha256, sha256Short: shortSha(fw.sha256) });
  } else if ('github' in fw) {
    const url = githubAssetUrl(fw.github);
    hosts.add(hostOf(url));
    risk = 'medium';
    add('fw', 'fleet.trust.fw.github', 'caution', {
      owner: fw.github.owner,
      repo: fw.github.repo,
      tag: fw.github.tag,
      asset: fw.github.asset,
      sha256: fw.sha256,
      sha256Short: shortSha(fw.sha256),
    });
  } else {
    risk = 'medium';
    add('fw', 'fleet.trust.fw.parts', 'caution', { count: fw.parts.length });
    for (const p of fw.parts) {
      hosts.add(hostOf(p.url));
      add(`part:${p.offset}`, 'fleet.trust.fw.part', 'caution', {
        offset: formatOffset(p.offset),
        url: p.url,
        host: hostOf(p.url),
        sha256: p.sha256,
        sha256Short: shortSha(p.sha256),
      });
    }
  }

  if (recipe.erase) {
    risk = 'high';
    add('erase', 'fleet.trust.erase', 'danger');
  } else {
    add('erase', 'fleet.trust.noErase', 'info');
  }

  if (recipe.files && recipe.files.length > 0) {
    add('files', 'fleet.trust.files', 'caution', { count: recipe.files.length });
    for (const f of recipe.files) {
      hosts.add(hostOf(f.url));
      const autorun = AUTORUN_FILES.has(f.devicePath);
      if (autorun) risk = 'high';
      add(`file:${f.devicePath}`, autorun ? 'fleet.trust.file.autorun' : 'fleet.trust.file', autorun ? 'danger' : 'caution', {
        devicePath: f.devicePath,
        url: f.url,
        host: hostOf(f.url),
        sha256: f.sha256,
        sha256Short: shortSha(f.sha256),
      });
    }
    if (risk === 'low') risk = 'medium';
  }

  if (recipe.wifi === 'ask') {
    risk = 'high';
    add('wifi', 'fleet.trust.wifi', 'caution');
  }

  if (recipe.test?.enabled) {
    add('test', 'fleet.trust.test', 'info', {
      i2c: recipe.test.i2c ? `SDA ${recipe.test.i2c.sda} / SCL ${recipe.test.i2c.scl}` : '-',
      led: recipe.test.led ?? '-',
    });
  }

  if (recipe.chips && recipe.chips.length > 0) add('chips', 'fleet.trust.chips', 'info', { chips: recipe.chips.join(', ') });
  else add('chips', 'fleet.trust.chips.any', 'info');

  const sortedHosts = [...hosts].sort();
  if (sortedHosts.length > 0) add('hosts', 'fleet.trust.hosts', 'caution', { hosts: sortedHosts.join(', '), count: sortedHosts.length });
  if (recipe.notes) add('notes', 'fleet.trust.notes', 'info', { notes: recipe.notes });

  return { items, hosts: sortedHosts, risk };
}

/** Does this recipe allow the given chip? A recipe without a chip list allows any chip. */
export function recipeAllowsChip(recipe: Recipe, chip: string | undefined): boolean {
  if (!recipe.chips || recipe.chips.length === 0) return true;
  return chip !== undefined && recipe.chips.includes(chip);
}
