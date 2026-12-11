/**
 * Snapshot (+ chip) -> ProjectPlan. Deterministic: decides WHAT would be flashed/uploaded and which values
 * are missing; it never touches a board. Everything returned is re-validated by lib/image before flashing.
 */
import type { ConfigField, Detection, PinUse, ProjectPlan, ReleaseAsset, ReleaseInfo, RepoSnapshot } from '../contracts';
import { chipByName } from '../chips';
import { mapFlasherFiles, parseFlasherArgs } from '../flasherArgs';
import { sha256Hex } from '../hash';
import { canonicalChip } from './chipNames';
import { detectProject, type DetectionDetail } from './detect';
import { RepoError, type Lang, type PlanNote } from './errors';
import { buildForChip, parseManifest } from './manifest';
import { describeNote, note } from './messages';
import { detectConfigFields, detectPinUses, planUploads } from './micropython';
import { chipForPioEnv, pickEnv } from './platformio';
import { bestForCleanInstall, findComponentSet, rankReleaseAssets, resolveAssetOffset, type AssetCandidate } from './releaseAssets';
import { basename, extname } from './snapshot';

export interface PlanOptions {
  /** Chip of the connected board (lib/chips name, e.g. "ESP32-S3"). */
  readonly chip?: string;
  readonly flashBytes?: number;
  /** PlatformIO environment chosen by the user. */
  readonly env?: string;
  readonly lang?: Lang;
  /**
   * Downloads a release asset (through /api/proxy) WHILE planning, to decide offsets of ambiguous files.
   * Also used by the parts' `load()`.
   */
  readonly fetchAsset?: (asset: ReleaseAsset) => Promise<Uint8Array>;
  /**
   * Downloads a release asset only when a part's `load()` is called (never while planning). Lets the plan stay cheap
   * while its parts remain downloadable. `fetchAsset` wins when both are given.
   */
  readonly loadAsset?: (asset: ReleaseAsset) => Promise<Uint8Array>;
  /** Downloads an https URL from a manifest (through /api/proxy). */
  readonly fetchUrl?: (url: string) => Promise<Uint8Array>;
  /** Only look at this release tag. */
  readonly releaseTag?: string;
}

export type CompileOption =
  | { readonly kind: 'use-release'; readonly candidates: readonly AssetCandidate[]; readonly releaseTag: string }
  | { readonly kind: 'convert-micropython'; readonly sketchFiles: readonly string[]; readonly lines: number }
  | { readonly kind: 'desktop-app'; readonly why: 'platformio' | 'esp-idf' | 'arduino' };

export type PlanResult =
  | {
      readonly ok: true;
      readonly plan: ProjectPlan;
      readonly detection: DetectionDetail;
      readonly notes: readonly PlanNote[];
      readonly chip: string | undefined;
      readonly candidates?: readonly AssetCandidate[];
    }
  | {
      readonly ok: false;
      readonly reason: 'needs_compile';
      readonly detection: DetectionDetail;
      readonly options: readonly CompileOption[];
      readonly notes: readonly PlanNote[];
      /** PlatformIO environment that best matches the chip, if any. */
      readonly suggestedEnv?: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'chip_required' | 'nothing_to_flash';
      readonly detection: DetectionDetail;
      readonly notes: readonly PlanNote[];
    };

type Part = ProjectPlan['flashParts'][number];

const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

function renderWarnings(notes: readonly PlanNote[], lang: Lang): string[] {
  return notes.filter((n) => n.severity !== 'info').map((n) => describeNote(n, lang));
}

/** Memoised loader so validation and flashing share one download. */
function memo<T>(fn: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | undefined;
  return () => (p ??= fn().catch((e) => {
    p = undefined;
    throw e;
  }));
}

async function verifiedAsset(asset: ReleaseAsset, fetchAsset: (a: ReleaseAsset) => Promise<Uint8Array>): Promise<Uint8Array> {
  const data = await fetchAsset(asset);
  if (asset.sha256 !== undefined) {
    const got = await sha256Hex(data);
    if (got !== asset.sha256.toLowerCase()) throw new RepoError('hash_mismatch', `SHA-256 mismatch for ${asset.name}`, { name: asset.name });
  }
  return data;
}

// ---------------------------------------------------------------------------------------------
// Release plan
// ---------------------------------------------------------------------------------------------

export interface ReleasePlan {
  readonly parts: readonly Part[];
  readonly notes: readonly PlanNote[];
  readonly candidates: readonly AssetCandidate[];
  readonly releaseTag: string | undefined;
}

/** Builds the flash parts for a release: best single merged/full image, else a bootloader+partitions+app set, else the app alone. */
export async function planFromRelease(releases: readonly ReleaseInfo[], chip: string, opts: PlanOptions = {}): Promise<ReleasePlan> {
  const notes: PlanNote[] = [];
  const scope = opts.releaseTag ? releases.filter((r) => r.tag === opts.releaseTag) : releases.filter((r) => r.assets.length > 0);
  const candidates = rankReleaseAssets(scope, chip, { ...(opts.flashBytes !== undefined ? { flashBytes: opts.flashBytes } : {}) });
  const best = bestForCleanInstall(candidates);
  if (!best) {
    // maybe a component set (bootloader + partitions + app) in one release
    for (const rel of scope) {
      const set = findComponentSet(rel, chip, opts.flashBytes);
      if (set) {
        notes.push(note('info', 'release_component_set'));
        const parts: Part[] = set.map((c) => ({
          offset: c.offset,
          name: c.asset.name,
          load: memo(() => verifiedAsset(c.asset, opts.fetchAsset ?? opts.loadAsset ?? rejectFetch)),
          ...(c.asset.sha256 ? { sha256: c.asset.sha256 } : {}),
        }));
        if (set.some((c) => !c.asset.sha256)) notes.push(note('info', 'release_hash_missing'));
        return { parts, notes, candidates, releaseTag: rel.tag };
      }
    }
    notes.push(note('error', 'release_no_match', { chip }));
    return { parts: [], notes, candidates, releaseTag: undefined };
  }

  // An app-only (or unlabeled) winner with a full component set next to it is better installed as the set.
  if (best.role === 'app' || best.role === 'unknown') {
    const rel = scope.find((r) => r.tag === best.release.tag);
    const set = rel ? findComponentSet(rel, chip, opts.flashBytes) : undefined;
    if (set) {
      notes.push(note('info', 'release_component_set'));
      const parts: Part[] = set.map((c) => ({
        offset: c.offset,
        name: c.asset.name,
        load: memo(() => verifiedAsset(c.asset, opts.fetchAsset ?? opts.loadAsset ?? rejectFetch)),
        ...(c.asset.sha256 ? { sha256: c.asset.sha256 } : {}),
      }));
      if (set.some((c) => !c.asset.sha256)) notes.push(note('info', 'release_hash_missing'));
      return { parts, notes, candidates, releaseTag: best.release.tag };
    }
  }

  for (const w of best.warnings) {
    if (w === 'needs_bootloader') notes.push(note('warning', 'release_app_only'));
    else if (w === 'role_unclear') notes.push(note('info', 'release_role_unclear'));
    else if (w === 'prerelease') notes.push(note('warning', 'release_prerelease', { tag: best.release.tag }));
    else if (w === 'no_chip_in_name') notes.push(note('info', 'release_no_chip_in_name'));
  }
  if (!best.asset.sha256) notes.push(note('info', 'release_hash_missing'));

  // Offset: by content when we can download, else by role.
  let offset = best.role === 'merged' || best.role === 'app' ? best.roleOffset : undefined;
  let load = memo(() => verifiedAsset(best.asset, opts.fetchAsset ?? opts.loadAsset ?? rejectFetch));
  if (opts.fetchAsset) {
    try {
      const data = await load();
      const resolved = resolveAssetOffset(data, chip, best.asset.name, opts.flashBytes);
      if (resolved.offset !== undefined) offset = resolved.offset;
      load = async () => data;
    } catch (err) {
      if (err instanceof RepoError && err.code === 'hash_mismatch') throw err;
      // leave offset by role; flashing re-downloads and re-validates
    }
  }
  if (offset === undefined) {
    notes.push(note('warning', 'release_download_needed'));
    return { parts: [], notes, candidates, releaseTag: best.release.tag };
  }
  return {
    parts: [{ offset, name: best.asset.name, load, ...(best.asset.sha256 ? { sha256: best.asset.sha256 } : {}) }],
    notes,
    candidates,
    releaseTag: best.release.tag,
  };
}

const rejectFetch = async (): Promise<Uint8Array> => {
  throw new RepoError('network', 'No download function was provided');
};

// ---------------------------------------------------------------------------------------------
// Sketch simplicity (for "convert to MicroPython")
// ---------------------------------------------------------------------------------------------

const COMPLEX_MARKERS = /xTaskCreate|freertos|\besp_\w+\s*\(|\basm\b|IRAM_ATTR|BLEDevice|NimBLE|lvgl|TFT_eSPI|FastLED|AsyncWebServer|WiFiClientSecure|esp_camera|ESP_NOW|esp_now/i;

export function assessSketch(snapshot: RepoSnapshot): { simple: boolean; lines: number; files: string[] } {
  const src = snapshot.files.filter((f) => ['ino', 'cpp', 'c', 'h', 'hpp'].includes(extname(f.path)) && !/(^|\/)(lib|libs|libraries|\.pio|test|tests)\//i.test(f.path) && f.text !== undefined);
  let lines = 0;
  let complex = false;
  const includes = new Set<string>();
  for (const f of src) {
    lines += f.text!.split(/\r?\n/).filter((l) => l.trim() !== '').length;
    if (COMPLEX_MARKERS.test(f.text!)) complex = true;
    for (const m of f.text!.matchAll(/#\s*include\s*[<"]([^>"]+)[>"]/g)) includes.add(m[1]!);
  }
  const simple = src.length > 0 && src.length <= 4 && lines <= 300 && includes.size <= 6 && !complex;
  return { simple, lines, files: src.map((f) => f.path) };
}

// ---------------------------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------------------------

export async function planProject(snapshot: RepoSnapshot, opts: PlanOptions = {}): Promise<PlanResult> {
  const lang = opts.lang ?? 'es';
  const detection = detectProject(snapshot, { lang });
  const notes: PlanNote[] = [];
  if (snapshot.truncated) notes.push(note('warning', 'truncated'));
  if (detection.extraScripts.length) notes.push(note('warning', 'pio_extra_scripts', { scripts: detection.extraScripts.join(', ') }));

  const chip = opts.chip !== undefined ? canonicalChip(opts.chip) ?? (chipByName(opts.chip) ? opts.chip : undefined) : undefined;
  if (opts.chip !== undefined && chip === undefined) notes.push(note('warning', 'chip_unknown', { chip: opts.chip }));

  const config: ConfigField[] = detectConfigFields(snapshot.files, lang);
  const pins: PinUse[] = detectPinUses(snapshot.files);
  if (config.some((c) => c.secret || c.default === undefined)) notes.push(note('info', 'secrets_found', { count: config.length }));

  const finish = (flashParts: ProjectPlan['flashParts'], uploads: ProjectPlan['uploads'], extra: PlanNote[], runtime?: 'micropython' | 'circuitpython', candidates?: readonly AssetCandidate[]): PlanResult => {
    const all = [...notes, ...extra];
    const plan: ProjectPlan = {
      detection,
      flashParts,
      uploads,
      ...(runtime ? { requiresRuntime: runtime } : {}),
      config,
      pins,
      warnings: renderWarnings(all, lang),
    };
    return { ok: true, plan, detection, notes: all, chip, ...(candidates ? { candidates } : {}) };
  };

  for (const kind of detection.kinds) {
    // ----- ESP Web Tools manifest ---------------------------------------------------------------
    if (kind === 'esp-web-tools-manifest') {
      if (!chip) return { ok: false, reason: 'chip_required', detection, notes: [...notes, note('info', 'chip_required')] };
      for (const path of detection.manifestPaths) {
        const file = snapshot.files.find((f) => f.path === path);
        const parsed = file?.text !== undefined ? parseManifest(file.text) : undefined;
        if (!parsed || !parsed.ok) {
          notes.push(note('warning', 'manifest_invalid'));
          continue;
        }
        const build = buildForChip(parsed.manifest, chip);
        if (!build) {
          notes.push(note('warning', 'manifest_no_build', { chip }));
          continue;
        }
        const parts: Part[] = [];
        const extra: PlanNote[] = [];
        let complete = true;
        for (const p of build.parts) {
          if (p.url !== undefined) {
            if (!opts.fetchUrl) {
              extra.push(note('warning', 'manifest_external_part', { url: p.url }));
              complete = false;
              continue;
            }
            const url = p.url;
            parts.push({ offset: p.offset, name: basename(p.path), load: memo(() => opts.fetchUrl!(url)) });
            continue;
          }
          const rel = resolveRelative(dirOf(path), p.path);
          const target = rel !== null ? snapshot.files.find((f) => f.path === rel) : undefined;
          if (!target?.load) {
            extra.push(note('warning', 'manifest_part_missing', { path: p.path }));
            complete = false;
            continue;
          }
          parts.push({ offset: p.offset, name: basename(p.path), load: target.load });
        }
        notes.push(...extra);
        if (complete && parts.length) return finish(parts, [], [], undefined);
      }
      continue;
    }

    // ----- flasher_args.json --------------------------------------------------------------------
    if (kind === 'flasher-args') {
      for (const path of detection.flasherArgsPaths) {
        const file = snapshot.files.find((f) => f.path === path);
        if (file?.text === undefined) continue;
        const parsed = parseFlasherArgs(file.text);
        if (!parsed.ok) continue;
        const dir = dirOf(path);
        const local = snapshot.files.filter((f) => (dir === '' ? true : f.path.startsWith(dir + '/'))).map((f) => ({ f, rel: dir === '' ? f.path : f.path.slice(dir.length + 1) }));
        const matches = mapFlasherFiles(parsed.entries, local.map((l) => l.rel));
        const extra: PlanNote[] = parsed.rejected.map((r) => note('warning', 'flasher_rejected', { key: r.key }));
        const parts: Part[] = [];
        let complete = true;
        for (const m of matches) {
          if (m.status === 'found') {
            const f = local[m.fileIndex]!.f;
            if (f.load) parts.push({ offset: m.entry.offset, name: basename(m.entry.path), load: f.load });
            else complete = false;
          } else {
            complete = false;
            extra.push(note('warning', m.status === 'missing' ? 'flasher_missing_file' : 'flasher_ambiguous_file', { path: m.entry.path, offset: '0x' + m.entry.offset.toString(16) }));
          }
        }
        if (complete && parts.length) return finish(parts, [], extra);
        notes.push(...extra);
      }
      continue;
    }

    // ----- MicroPython / CircuitPython ----------------------------------------------------------
    if (kind === 'micropython' || kind === 'circuitpython') {
      const up = planUploads(snapshot, kind, detection.pythonRoot);
      const extra = [...up.notes, note('warning', 'requires_runtime', { runtime: kind })];
      return finish([], up.uploads, extra, kind);
    }

    // ----- Prebuilt release binaries ------------------------------------------------------------
    if (kind === 'release-binaries') {
      if (!chip) return { ok: false, reason: 'chip_required', detection, notes: [...notes, note('info', 'chip_required')] };
      const rel = await planFromRelease(snapshot.releases ?? [], chip, opts);
      if (rel.parts.length) return finish(rel.parts, [], [...rel.notes], undefined, rel.candidates);
      notes.push(...rel.notes);
      // loose .bin files in the project (a folder with only a firmware image)
      const loose = snapshot.files.filter((f) => /\.bin$/i.test(f.path) && f.load);
      if (loose.length === 1 && (snapshot.releases ?? []).length === 0) {
        return finish([{ offset: 0, name: basename(loose[0]!.path), load: loose[0]!.load! }], [], [note('info', 'release_role_unclear')]);
      }
      continue;
    }
  }

  // ----- Sources that need a compiler ---------------------------------------------------------
  if (detection.needsCompile) {
    const options: CompileOption[] = [];
    const releases = (snapshot.releases ?? []).filter((r) => r.assets.some((a) => /\.bin$/i.test(a.name)));
    if (releases.length) {
      const cands = chip ? rankReleaseAssets(releases, chip, opts.flashBytes !== undefined ? { flashBytes: opts.flashBytes } : {}) : rankReleaseAssets(releases, 'ESP32');
      options.push({ kind: 'use-release', candidates: chip ? cands : [], releaseTag: releases[0]!.tag });
    }
    const sketch = assessSketch(snapshot);
    if (sketch.simple && (detection.primary === 'arduino' || detection.primary === 'platformio')) {
      options.push({ kind: 'convert-micropython', sketchFiles: sketch.files, lines: sketch.lines });
    }
    options.push({ kind: 'desktop-app', why: detection.primary as 'platformio' | 'esp-idf' | 'arduino' });

    let suggestedEnv: string | undefined;
    if (detection.pio) {
      const env = opts.env ? detection.pio.envs.find((e) => e.name === opts.env) : pickEnv(detection.pio, chip);
      if (env) {
        suggestedEnv = env.name;
        notes.push(note('info', 'env_picked', { env: env.name }));
        if (chip && chipForPioEnv(env) !== undefined && chipForPioEnv(env) !== chip) notes.push(note('warning', 'env_not_for_chip', { chip }));
      } else if (chip) notes.push(note('warning', 'env_not_for_chip', { chip }));
    }
    notes.push(note('info', 'needs_compile'));
    return { ok: false, reason: 'needs_compile', detection, options, notes, ...(suggestedEnv ? { suggestedEnv } : {}) };
  }

  notes.push(note('error', 'nothing_to_flash'));
  return { ok: false, reason: 'nothing_to_flash', detection, notes };
}

/** Resolves `rel` (may contain ./ and ../ but never escapes the root) against `dir`; null if it escapes. */
function resolveRelative(dir: string, rel: string): string | null {
  const out = dir === '' ? [] : dir.split('/');
  for (const seg of rel.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.length ? out.join('/') : null;
}

export type { Detection };
