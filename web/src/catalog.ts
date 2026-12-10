/**
 * MicroPython catalog. The list of images (chip, version, file, offset, pinned SHA-256) comes from
 * `firmware.sources.json`, shared with the build-time fetch script. The images that were really bundled in
 * this build are listed in `/firmware/catalog.json` ({chip, version, file, offset, sha256, size}) and every
 * entry of it is cross-checked against the sources before it can be used.
 *
 * Firmware is only ever fetched from `/firmware/<file>` for a `file` that exists in the known sources:
 * no URL, query string or hash parameter can point the app at arbitrary firmware.
 */
import { images as sourceImages } from '../firmware.sources.json';
import { parseOffset } from './lib/offsets';

export interface SourceImage {
  readonly id: string;
  readonly chip: string;
  readonly label: string;
  readonly version: string;
  readonly file: string;
  readonly offset: number;
  /** Pinned SHA-256, or null while the image is trust-on-first-use (see firmware.lock.json). */
  readonly sha256: string | null;
}

export interface BuiltImage {
  readonly chip: string;
  readonly version: string;
  readonly file: string;
  readonly offset: number;
  readonly sha256: string;
  readonly size: number;
}

export type EntryStatus = 'ready' | 'not_bundled' | 'invalid';
export type InvalidReason = 'bad_entry' | 'pin_mismatch' | 'offset_mismatch';

export interface CatalogEntry {
  readonly source: SourceImage;
  readonly status: EntryStatus;
  readonly built?: BuiltImage;
  readonly reason?: InvalidReason;
}

export const MAX_CATALOG_IMAGE_BYTES = 8 * 1024 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.bin$/;

export function parseSources(raw: unknown): SourceImage[] {
  const images = (raw as { images?: unknown }).images;
  if (!Array.isArray(images)) throw new Error('firmware.sources.json: "images" must be an array');
  return images.map((item: Record<string, unknown>) => {
    const offset = parseOffset(String(item['offset']));
    const sha = item['sha256'];
    if (!offset.ok) throw new Error(`firmware.sources.json: bad offset for ${String(item['id'])}`);
    if (typeof item['file'] !== 'string' || !FILE_NAME.test(item['file'])) throw new Error('firmware.sources.json: bad file name');
    if (sha !== null && !(typeof sha === 'string' && HEX64.test(sha))) throw new Error('firmware.sources.json: bad sha256');
    return {
      id: String(item['id']),
      chip: String(item['chip']),
      label: String(item['label']),
      version: String(item['version']),
      file: item['file'],
      offset: offset.value,
      sha256: sha as string | null,
    };
  });
}

export const SOURCES: readonly SourceImage[] = parseSources({ images: sourceImages });

function parseBuilt(raw: unknown): BuiltImage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const offset = typeof r['offset'] === 'number' ? r['offset'] : NaN;
  const size = typeof r['size'] === 'number' ? r['size'] : NaN;
  if (
    typeof r['chip'] !== 'string' ||
    typeof r['version'] !== 'string' ||
    typeof r['file'] !== 'string' ||
    !FILE_NAME.test(r['file']) ||
    typeof r['sha256'] !== 'string' ||
    !HEX64.test(r['sha256']) ||
    !Number.isInteger(size) ||
    size <= 0 ||
    size > MAX_CATALOG_IMAGE_BYTES ||
    !Number.isInteger(offset) ||
    offset < 0
  ) {
    return null;
  }
  return { chip: r['chip'], version: r['version'], file: r['file'], offset, sha256: r['sha256'], size };
}

/** Combines the known sources with whatever `/firmware/catalog.json` says was bundled. */
export function resolveCatalog(sources: readonly SourceImage[], rawCatalog: unknown): CatalogEntry[] {
  const list = (rawCatalog as { images?: unknown } | null)?.images;
  const builtRaw: unknown[] = Array.isArray(list) ? list : [];
  return sources.map((source): CatalogEntry => {
    const candidate = builtRaw.find((b) => (b as { file?: unknown } | null)?.file === source.file);
    if (candidate === undefined) return { source, status: 'not_bundled' };
    const built = parseBuilt(candidate);
    if (!built || built.chip !== source.chip || built.version !== source.version) {
      return { source, status: 'invalid', reason: 'bad_entry' };
    }
    if (built.offset !== source.offset) return { source, status: 'invalid', reason: 'offset_mismatch' };
    if (source.sha256 !== null && built.sha256 !== source.sha256) {
      return { source, status: 'invalid', reason: 'pin_mismatch' };
    }
    return { source, status: 'ready', built };
  });
}

export type CatalogCheck = { ok: true } | { ok: false; reason: 'not_ready' | 'size' | 'pin' | 'sha256' };

/** Compares fetched bytes (size + SHA-256) with the catalog entry and, when present, the pinned hash. */
export function checkCatalogBytes(entry: CatalogEntry, size: number, sha256: string): CatalogCheck {
  if (entry.status !== 'ready' || !entry.built) return { ok: false, reason: 'not_ready' };
  if (entry.source.sha256 !== null && sha256 !== entry.source.sha256) return { ok: false, reason: 'pin' };
  if (sha256 !== entry.built.sha256) return { ok: false, reason: 'sha256' };
  if (size !== entry.built.size) return { ok: false, reason: 'size' };
  return { ok: true };
}

export function entriesForChip(entries: readonly CatalogEntry[], chipName: string): CatalogEntry[] {
  return entries.filter((e) => e.source.chip === chipName);
}

/** `#catalog=<id>` may only name an id that exists in the known sources. */
export function parseDeepLink(hash: string, entries: readonly CatalogEntry[]): CatalogEntry | undefined {
  const m = /^#catalog=([A-Za-z0-9._-]{1,64})$/.exec(hash);
  if (!m) return undefined;
  return entries.find((e) => e.source.id === m[1]);
}

export const firmwareUrl = (file: string): string => `/firmware/${file}`;

export async function loadCatalog(fetchFn: typeof fetch = fetch): Promise<CatalogEntry[]> {
  try {
    const res = await fetchFn('/firmware/catalog.json', { cache: 'no-cache' });
    if (!res.ok) return resolveCatalog(SOURCES, null);
    return resolveCatalog(SOURCES, await res.json());
  } catch {
    return resolveCatalog(SOURCES, null);
  }
}

/** Downloads a ready entry from this same origin, refusing anything over the size cap. */
export async function fetchCatalogImage(
  entry: CatalogEntry,
  onProgress?: (received: number, total: number) => void,
  fetchFn: typeof fetch = fetch,
): Promise<Uint8Array> {
  if (entry.status !== 'ready' || !entry.built) throw new Error('catalog entry is not available');
  const res = await fetchFn(firmwareUrl(entry.built.file), { cache: 'no-cache' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const expected = entry.built.size;
  const chunks: Uint8Array[] = [];
  let received = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.length;
    if (received > Math.min(expected, MAX_CATALOG_IMAGE_BYTES)) {
      await reader.cancel();
      throw new Error('firmware larger than expected');
    }
    chunks.push(value);
    onProgress?.(received, expected);
  }
  const out = new Uint8Array(received);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
