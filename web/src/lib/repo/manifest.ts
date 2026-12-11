/**
 * ESP Web Tools manifest (https://esphome.github.io/esp-web-tools/) parsing and validation.
 * A manifest is untrusted input: every part path is resolved against the manifest URL and must end up on
 * https; offsets must be sector-aligned integers.
 */
import { FLASH_SECTOR } from '../offsets';
import { canonicalChip } from './chipNames';

export const MAX_MANIFEST_BYTES = 256 * 1024;
export const MAX_BUILDS = 16;
export const MAX_PARTS = 32;

export interface ManifestPart {
  /** Path exactly as written in the manifest. */
  readonly path: string;
  readonly offset: number;
  /** Absolute https URL (resolved against the manifest URL, or the repo file when no URL is known). */
  readonly url: string | undefined;
}

export interface ManifestBuild {
  /** Raw `chipFamily` string. */
  readonly chipFamily: string;
  /** Our chip name, or undefined when the family is not one we know. */
  readonly chip: string | undefined;
  readonly parts: readonly ManifestPart[];
}

export interface WebToolsManifest {
  readonly name: string;
  readonly version: string | undefined;
  readonly newInstallPromptErase: boolean;
  readonly improv: boolean;
  readonly builds: readonly ManifestBuild[];
}

export type ManifestIssueCode =
  | 'json'
  | 'shape'
  | 'no_builds'
  | 'too_many_builds'
  | 'too_many_parts'
  | 'bad_part'
  | 'bad_offset'
  | 'unaligned_offset'
  | 'not_https'
  | 'unknown_chip';

export interface ManifestIssue {
  readonly code: ManifestIssueCode;
  readonly detail?: string;
}

export type ManifestParse = { ok: true; manifest: WebToolsManifest; issues: ManifestIssue[] } | { ok: false; issues: ManifestIssue[] };

/** Cheap check used by project detection (no URL needed). */
export function looksLikeManifest(text: string): boolean {
  if (text.length > MAX_MANIFEST_BYTES) return false;
  try {
    const j = JSON.parse(text) as unknown;
    return typeof j === 'object' && j !== null && Array.isArray((j as { builds?: unknown }).builds) && (j as { builds: unknown[] }).builds.some((b) => typeof b === 'object' && b !== null && 'chipFamily' in b);
  } catch {
    return false;
  }
}

function resolvePart(path: string, baseUrl: string | undefined, issues: ManifestIssue[]): string | undefined {
  // Never accept scheme-relative or non-https absolute URLs, whatever the base.
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) {
    if (!/^https:\/\//i.test(path)) {
      issues.push({ code: 'not_https', detail: path });
      return undefined;
    }
  }
  if (path.startsWith('//') || path.includes('\\')) {
    issues.push({ code: 'bad_part', detail: path });
    return undefined;
  }
  try {
    const u = baseUrl ? new URL(path, baseUrl) : new URL(path);
    if (u.protocol !== 'https:') {
      issues.push({ code: 'not_https', detail: path });
      return undefined;
    }
    if (u.username || u.password) {
      issues.push({ code: 'bad_part', detail: path });
      return undefined;
    }
    return u.toString();
  } catch {
    return undefined; // relative path with no base: fine, caller resolves it against repo files
  }
}

/**
 * @param text manifest JSON
 * @param manifestUrl where the manifest came from (https only), used to resolve relative `path`s
 */
export function parseManifest(text: string, manifestUrl?: string): ManifestParse {
  const issues: ManifestIssue[] = [];
  if (manifestUrl !== undefined) {
    try {
      if (new URL(manifestUrl).protocol !== 'https:') return { ok: false, issues: [{ code: 'not_https', detail: manifestUrl }] };
    } catch {
      return { ok: false, issues: [{ code: 'shape', detail: 'manifest url' }] };
    }
  }
  if (text.length > MAX_MANIFEST_BYTES) return { ok: false, issues: [{ code: 'shape', detail: 'too large' }] };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, issues: [{ code: 'json' }] };
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return { ok: false, issues: [{ code: 'shape' }] };
  const o = json as Record<string, unknown>;
  if (!Array.isArray(o['builds']) || o['builds'].length === 0) return { ok: false, issues: [{ code: 'no_builds' }] };
  if (o['builds'].length > MAX_BUILDS) return { ok: false, issues: [{ code: 'too_many_builds' }] };

  const builds: ManifestBuild[] = [];
  for (const b of o['builds'] as unknown[]) {
    if (typeof b !== 'object' || b === null) {
      issues.push({ code: 'shape' });
      continue;
    }
    const bo = b as Record<string, unknown>;
    const family = typeof bo['chipFamily'] === 'string' ? bo['chipFamily'] : '';
    const chip = canonicalChip(family);
    if (!chip) issues.push({ code: 'unknown_chip', detail: family });
    const rawParts = bo['parts'];
    if (!Array.isArray(rawParts) || rawParts.length === 0) {
      issues.push({ code: 'bad_part', detail: 'parts' });
      continue;
    }
    if (rawParts.length > MAX_PARTS) {
      issues.push({ code: 'too_many_parts' });
      continue;
    }
    const parts: ManifestPart[] = [];
    let valid = true;
    for (const p of rawParts as unknown[]) {
      const po = (typeof p === 'object' && p !== null ? p : {}) as Record<string, unknown>;
      const path = po['path'];
      const offset = po['offset'];
      if (typeof path !== 'string' || path === '' || path.length > 1024) {
        issues.push({ code: 'bad_part' });
        valid = false;
        continue;
      }
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > 0xffffffff) {
        issues.push({ code: 'bad_offset', detail: path });
        valid = false;
        continue;
      }
      if (offset % FLASH_SECTOR !== 0) {
        issues.push({ code: 'unaligned_offset', detail: path });
        valid = false;
        continue;
      }
      const url = resolvePart(path, manifestUrl, issues);
      if (url === undefined && (manifestUrl !== undefined || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(path) || path.includes('\\'))) {
        valid = false;
        continue;
      }
      parts.push({ path, offset, url });
    }
    if (valid && parts.length > 0) builds.push({ chipFamily: family, chip, parts });
  }
  if (builds.length === 0) return { ok: false, issues };
  return {
    ok: true,
    issues,
    manifest: {
      name: typeof o['name'] === 'string' ? o['name'] : 'Firmware',
      version: typeof o['version'] === 'string' ? o['version'] : undefined,
      newInstallPromptErase: o['new_install_prompt_erase'] === true,
      improv: o['improv'] === true || (typeof o['new_install_improv_wait_time'] === 'number' && o['new_install_improv_wait_time'] > 0),
      builds,
    },
  };
}

/** The build for `chip`, if any. */
export function buildForChip(m: WebToolsManifest, chip: string): ManifestBuild | undefined {
  return m.builds.find((b) => b.chip === chip);
}
