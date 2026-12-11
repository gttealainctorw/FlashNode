/**
 * Minimal, safe parser for `platformio.ini` (INI with PlatformIO conventions): sections, multi-line values,
 * `;`/`#` comments, `extends`, and the `[env]` base section. Nothing is evaluated or executed.
 */

export interface PioEnv {
  readonly name: string;
  readonly board: string | undefined;
  readonly platform: string | undefined;
  readonly framework: readonly string[];
  /** `board_build.*` keys without the prefix (e.g. `partitions`, `flash_mode`, `mcu`). */
  readonly boardBuild: Readonly<Record<string, string>>;
  readonly extraScripts: readonly string[];
  readonly buildFlags: readonly string[];
  readonly libDeps: readonly string[];
  readonly uploadSpeed: string | undefined;
  readonly monitorSpeed: string | undefined;
  readonly extends: readonly string[];
  /** Raw merged key/values (after `[env]` and `extends`). */
  readonly options: Readonly<Record<string, string>>;
}

export interface PioConfig {
  readonly envs: readonly PioEnv[];
  readonly defaultEnvs: readonly string[];
  /** True when any section declares `extra_scripts` (arbitrary Python at build time). */
  readonly hasExtraScripts: boolean;
  readonly extraScripts: readonly string[];
}

type Section = Map<string, string>;

function stripInlineComment(line: string): string {
  // PlatformIO supports "; comment" after whitespace; `#` only at line start.
  const idx = line.search(/\s;/);
  return idx >= 0 ? line.slice(0, idx) : line;
}

function parseSections(text: string): Map<string, Section> {
  const sections = new Map<string, Section>();
  let current: Section | undefined;
  let lastKey: string | undefined;
  for (const rawLine of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === '') {
      // blank line inside a multi-line value is kept as a separator
      continue;
    }
    if (trimmed.startsWith(';') || trimmed.startsWith('#')) continue;
    const header = /^\[([^\]]+)\]\s*$/.exec(trimmed);
    if (header && !/^\s/.test(rawLine)) {
      const name = header[1]!.trim();
      current = sections.get(name) ?? new Map();
      sections.set(name, current);
      lastKey = undefined;
      continue;
    }
    if (!current) continue;
    if (/^\s/.test(rawLine) && lastKey !== undefined) {
      const prev = current.get(lastKey) ?? '';
      current.set(lastKey, prev + '\n' + stripInlineComment(trimmed));
      continue;
    }
    const kv = /^([A-Za-z0-9_.\-]+)\s*[=:]\s*(.*)$/.exec(stripInlineComment(trimmed));
    if (kv) {
      lastKey = kv[1]!.toLowerCase();
      current.set(lastKey, kv[2]!.trim());
    }
  }
  return sections;
}

export function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter((s) => s !== '' && !s.startsWith(';') && !s.startsWith('#'));
}

export function parsePlatformio(text: string): PioConfig {
  const sections = parseSections(text);
  const base = sections.get('env');
  const resolve = (name: string, seen: Set<string>): Record<string, string> => {
    const sec = sections.get(`env:${name}`);
    const merged: Record<string, string> = {};
    if (base) for (const [k, v] of base) merged[k] = v;
    if (!sec) return merged;
    const parents = splitList(sec.get('extends'));
    for (const p of parents) {
      const parentName = p.replace(/^env:/, '');
      const parentSection = p.startsWith('env:') || sections.has(`env:${parentName}`) ? `env:${parentName}` : p;
      if (seen.has(parentSection)) continue;
      seen.add(parentSection);
      const parent = parentSection.startsWith('env:') ? resolve(parentSection.slice(4), seen) : Object.fromEntries(sections.get(parentSection) ?? []);
      Object.assign(merged, parent);
    }
    for (const [k, v] of sec) merged[k] = v;
    return merged;
  };

  const envs: PioEnv[] = [];
  const allScripts: string[] = [];
  for (const secName of sections.keys()) {
    if (!secName.startsWith('env:')) continue;
    const name = secName.slice(4).trim();
    const o = resolve(name, new Set([secName]));
    const boardBuild: Record<string, string> = {};
    for (const [k, v] of Object.entries(o)) if (k.startsWith('board_build.')) boardBuild[k.slice('board_build.'.length)] = v;
    const scripts = splitList(o['extra_scripts']);
    allScripts.push(...scripts);
    envs.push({
      name,
      board: o['board'] || undefined,
      platform: o['platform'] || undefined,
      framework: splitList(o['framework']),
      boardBuild,
      extraScripts: scripts,
      buildFlags: (o['build_flags'] ?? '').split(/\s+|\n/).filter(Boolean),
      libDeps: splitList(o['lib_deps']),
      uploadSpeed: o['upload_speed'] || undefined,
      monitorSpeed: o['monitor_speed'] || undefined,
      extends: splitList(sections.get(secName)?.get('extends')),
      options: o,
    });
  }
  const pioSection = sections.get('platformio');
  if (base) allScripts.push(...splitList(base.get('extra_scripts')));
  if (pioSection) allScripts.push(...splitList(pioSection.get('extra_scripts')));
  const unique = [...new Set(allScripts)];
  return {
    envs,
    defaultEnvs: splitList(pioSection?.get('default_envs')),
    hasExtraScripts: unique.length > 0,
    extraScripts: unique,
  };
}

/** Chip name (as in lib/chips) a PlatformIO env targets, or undefined if it cannot be told. */
export function chipForPioEnv(env: PioEnv): string | undefined {
  const mcu = env.boardBuild['mcu']?.toLowerCase();
  if (mcu) {
    const m = chipFromToken(mcu);
    if (m) return m;
  }
  if (env.platform && /espressif8266/i.test(env.platform)) return 'ESP8266';
  const fromBoard = env.board ? chipFromToken(env.board.toLowerCase()) : undefined;
  if (fromBoard) return fromBoard;
  if (env.platform && /espressif32/i.test(env.platform)) return env.board ? 'ESP32' : undefined;
  return undefined;
}

const CHIP_PATTERNS: readonly [RegExp, string][] = [
  [/esp32[-_]?s3|(?:^|[^a-z0-9])s3(?:$|[^a-z0-9])|[a-z]s3(?:$|[-_])/, 'ESP32-S3'],
  [/esp32[-_]?s2|(?:^|[^a-z0-9])s2(?:$|[^a-z0-9])/, 'ESP32-S2'],
  [/esp32[-_]?c3|(?:^|[^a-z0-9])c3(?:$|[^a-z0-9])|[a-z]c3(?:$|[-_])|supermini/, 'ESP32-C3'],
  [/esp32[-_]?c6|(?:^|[^a-z0-9])c6(?:$|[^a-z0-9])/, 'ESP32-C6'],
  [/esp32[-_]?c2/, 'ESP32-C2'],
  [/esp32[-_]?c5/, 'ESP32-C5'],
  [/esp32[-_]?h2/, 'ESP32-H2'],
  [/esp32[-_]?p4/, 'ESP32-P4'],
  [/esp8266|nodemcuv2|d1_mini|\bd1\b|esp01|esp12/, 'ESP8266'],
  [/esp32|nodemcu-32s|lolin32|wemos[-_]?d1[-_]?mini32|ttgo|m5stack|featheresp32|firebeetle32|wroom|wrover|doit/, 'ESP32'],
];

function chipFromToken(token: string): string | undefined {
  for (const [re, chip] of CHIP_PATTERNS) if (re.test(token)) return chip;
  return undefined;
}

/** Picks the env best matching the connected chip (undefined chip: default_envs, then the first env). */
export function pickEnv(cfg: PioConfig, chip?: string): PioEnv | undefined {
  if (chip) {
    const exact = cfg.envs.find((e) => chipForPioEnv(e) === chip);
    if (exact) return exact;
    return undefined;
  }
  for (const name of cfg.defaultEnvs) {
    const e = cfg.envs.find((x) => x.name === name);
    if (e) return e;
  }
  return cfg.envs[0];
}
