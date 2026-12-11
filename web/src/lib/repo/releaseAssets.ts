/**
 * Chooses which release asset to flash for a given chip. Names are only a hint: the image is always
 * re-inspected (lib/image.ts) once downloaded, and nothing is written without passing validatePlan.
 */
import type { ReleaseAsset, ReleaseInfo } from '../contracts';
import { chipByName, targetFor, type ChipTarget } from '../chips';
import { APP_OFFSET, inspectPart, MAX_IMAGE_BYTES, PARTITION_TABLE_OFFSET, suggestOffset, type PartReport } from '../image';
import { chipsInName } from './chipNames';

export type AssetRole = 'merged' | 'app' | 'bootloader' | 'partitions' | 'boot-app0' | 'data' | 'unknown';

export type ExcludeReason = 'not_bin' | 'other_chip' | 'component' | 'too_small' | 'too_large' | 'exceeds_flash' | 'debug_symbols';

export type AssetReason =
  | 'chip_in_name'
  | 'generic_name'
  | 'merged_name'
  | 'full_flash_size'
  | 'stable_release'
  | 'newest_release';

export type AssetWarning = 'needs_bootloader' | 'role_unclear' | 'prerelease' | 'no_chip_in_name';

export interface AssetCandidate {
  readonly asset: ReleaseAsset;
  readonly release: { readonly tag: string; readonly name: string; readonly prerelease: boolean };
  readonly role: AssetRole;
  readonly score: number;
  readonly reasons: readonly AssetReason[];
  readonly warnings: readonly AssetWarning[];
  /** Set when the asset must not be offered as a flash image for this chip. */
  readonly excluded?: ExcludeReason;
  /** Offset implied by the role (merged -> 0, bootloader -> chip bootloader offset...), undefined for unknown/app-less. */
  readonly roleOffset?: number;
}

const tokens = (name: string): string[] => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function classifyAssetRole(name: string): AssetRole {
  const lower = name.toLowerCase();
  const t = new Set(tokens(name));
  if (/boot[_-]?app0/.test(lower)) return 'boot-app0';
  if (/bootloader/.test(lower)) return 'bootloader';
  if (/partition/.test(lower)) return 'partitions';
  if (['spiffs', 'littlefs', 'fatfs', 'filesystem', 'fs', 'nvs', 'otadata'].some((k) => t.has(k)) || /(^|[^a-z])data\.bin$/.test(lower)) return 'data';
  if (/merged|factory|combined|complete|(^|[^a-z0-9])full([^a-z0-9]|$)|all[-_]?in[-_]?one|flash[-_]?image|fullflash/.test(lower)) return 'merged';
  if (t.has('ota') || t.has('update') || t.has('upgrade') || t.has('app') || /app[-_]?only/.test(lower)) return 'app';
  return 'unknown';
}

/** Offset implied by role, for the connected chip. */
export function roleOffset(role: AssetRole, target: ChipTarget): number | undefined {
  switch (role) {
    case 'merged':
      return 0;
    case 'bootloader':
      return target.bootloaderOffset;
    case 'partitions':
      return PARTITION_TABLE_OFFSET;
    case 'boot-app0':
      return 0xe000;
    case 'app':
      return APP_OFFSET;
    default:
      return undefined;
  }
}

const MIB = 1024 * 1024;
const POWER_OF_TWO_FLASH = new Set([1, 2, 4, 8, 16].map((m) => m * MIB));

export interface RankOptions {
  readonly flashBytes?: number;
  /** Keep excluded assets in the result (flagged) for "why not this one?" UIs. */
  readonly includeExcluded?: boolean;
}

export function rankReleaseAssets(releases: readonly ReleaseInfo[], chip: string, opts: RankOptions = {}): AssetCandidate[] {
  const target = targetFor(chip, opts.flashBytes);
  const out: AssetCandidate[] = [];
  releases.forEach((rel, relIndex) => {
    for (const asset of rel.assets) {
      out.push(scoreAsset(asset, rel, relIndex, chip, target, opts));
    }
  });
  const list = opts.includeExcluded ? out : out.filter((c) => c.excluded === undefined);
  return list.sort((a, b) => Number(a.excluded !== undefined) - Number(b.excluded !== undefined) || b.score - a.score || a.asset.name.length - b.asset.name.length);
}

function scoreAsset(asset: ReleaseAsset, rel: ReleaseInfo, relIndex: number, chip: string, target: ChipTarget, opts: RankOptions): AssetCandidate {
  const reasons: AssetReason[] = [];
  const warnings: AssetWarning[] = [];
  const role = classifyAssetRole(asset.name);
  const base = { asset, release: { tag: rel.tag, name: rel.name, prerelease: rel.prerelease }, role };
  const rOff = roleOffset(role, target);
  const withOff = rOff !== undefined ? { roleOffset: rOff } : {};
  const exclude = (excluded: ExcludeReason): AssetCandidate => ({ ...base, score: -1000, reasons, warnings, excluded, ...withOff });

  if (!/\.bin$/i.test(asset.name)) return exclude('not_bin');
  if (/\.(elf|map)\./i.test(asset.name) || /(^|[^a-z])(debug|symbols)([^a-z]|\.)/i.test(asset.name)) return exclude('debug_symbols');
  const named = chipsInName(asset.name);
  if (named.size > 0 && !named.has(chip)) return exclude('other_chip');
  if (role === 'bootloader' || role === 'partitions' || role === 'boot-app0' || role === 'data') return exclude('component');
  if (asset.size > 0 && asset.size < 32 * 1024) return exclude('too_small');
  if (asset.size > MAX_IMAGE_BYTES) return exclude('too_large');
  if (opts.flashBytes !== undefined && asset.size > opts.flashBytes) return exclude('exceeds_flash');

  let score = 0;
  if (named.has(chip)) {
    score += 50;
    reasons.push('chip_in_name');
  } else {
    score += 5;
    reasons.push('generic_name');
    warnings.push('no_chip_in_name');
  }
  if (role === 'merged') {
    score += 40;
    reasons.push('merged_name');
    if (POWER_OF_TWO_FLASH.has(asset.size)) {
      score += 10;
      reasons.push('full_flash_size');
    }
  } else if (role === 'app') {
    score -= 60; // OTA/update images are a last resort: they need a bootloader already on the board
    warnings.push('needs_bootloader');
  } else {
    // "firmware.bin": usually the app image alone, but names say nothing. The content decides later.
    score += 5;
    warnings.push('role_unclear');
  }
  if (rel.prerelease) {
    score -= 10;
    warnings.push('prerelease');
  } else {
    reasons.push('stable_release');
  }
  score -= relIndex * 2;
  if (relIndex === 0) reasons.push('newest_release');
  return { ...base, score, reasons, warnings, ...withOff };
}

/** Best candidate for a clean install, or undefined. */
export function bestForCleanInstall(cands: readonly AssetCandidate[]): AssetCandidate | undefined {
  return cands.find((c) => c.excluded === undefined);
}

// ---------------------------------------------------------------------------------------------
// Component sets (bootloader + partitions + app [+ boot_app0]) shipped side by side
// ---------------------------------------------------------------------------------------------

export interface ComponentPart {
  readonly asset: ReleaseAsset;
  readonly role: AssetRole;
  readonly offset: number;
}

/**
 * Releases built with Arduino/PlatformIO often ship `bootloader.bin`, `partitions.bin`, `boot_app0.bin` and
 * `firmware.bin` separately. Returns them with their conventional offsets when the set is complete enough
 * (partition table AND an app image).
 */
export function findComponentSet(release: ReleaseInfo, chip: string, flashBytes?: number): ComponentPart[] | undefined {
  const target = targetFor(chip, flashBytes);
  const parts: ComponentPart[] = [];
  const roles: Partial<Record<AssetRole, ComponentPart>> = {};
  for (const asset of release.assets) {
    if (!/\.bin$/i.test(asset.name)) continue;
    const named = chipsInName(asset.name);
    if (named.size > 0 && !named.has(chip)) continue;
    const role = classifyAssetRole(asset.name);
    const off = roleOffset(role === 'unknown' ? 'app' : role, target);
    if (off === undefined || role === 'merged' || role === 'data') continue;
    const effective: AssetRole = role === 'unknown' ? 'app' : role;
    const prev = roles[effective];
    // prefer the one that names the chip
    if (prev && chipsInName(prev.asset.name).has(chip) && !named.has(chip)) continue;
    roles[effective] = { asset, role: effective, offset: off };
  }
  if (!roles['partitions'] || !roles['app']) return undefined;
  for (const r of ['bootloader', 'partitions', 'boot-app0', 'app'] as const) {
    const p = roles[r];
    if (p) parts.push(p);
  }
  return parts.sort((a, b) => a.offset - b.offset);
}

// ---------------------------------------------------------------------------------------------
// Content-based offset (after download)
// ---------------------------------------------------------------------------------------------

export interface ResolvedOffset {
  readonly offset: number | undefined;
  readonly report: PartReport | undefined;
}

/**
 * Offset from the file CONTENT (lib/image `suggestOffset`): a merged image (0xFF padding up to the
 * bootloader, or a bootloader at offset 0 followed by a partition table) -> 0x0. The report is the usual
 * lib/image inspection at that offset (chip id, truncation...).
 */
export function resolveAssetOffset(data: Uint8Array, chip: string, name = 'asset.bin', flashBytes?: number): ResolvedOffset {
  const known = chipByName(chip);
  if (!known) return { offset: undefined, report: undefined };
  const target = targetFor(chip, flashBytes);
  const offset = suggestOffset(data, target);
  if (offset === undefined) return { offset: undefined, report: undefined };
  return { offset, report: inspectPart({ name, offset, data }, target) };
}
