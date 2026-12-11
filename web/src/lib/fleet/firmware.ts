/**
 * Turns a validated recipe into the bytes a board will receive. Used by the Classroom runner (`state/fleet.svelte.ts`).
 *
 * Every byte that comes from the network is checked against the SHA-256 written in the recipe BEFORE it can reach a
 * board (the recipe validator already made the hash mandatory). Catalog images use the catalog's own pinned checks.
 * Downloads go directly to hosts that allow CORS and through `/api/proxy` for the rest (`routeFor`); the proxy
 * enforces its own allow-list on the server.
 *
 * `fetch` is injected so everything is testable offline.
 */
import { checkCatalogBytes, fetchCatalogImage, MAX_CATALOG_IMAGE_BYTES, type CatalogEntry } from '../catalog';
import { targetFor } from '../chips';
import { sha256Hex } from '../hash';
import { MAX_IMAGE_BYTES, suggestOffset, type PlanPart } from '../image';
import { proxyUrl, routeFor } from '../repo/hosts';
import type { HistorySource } from './history';
import { githubAssetUrl, type Recipe } from './recipe';

export const FIRMWARE_ERROR_CODES = [
  'blocked_host',
  'http',
  'network',
  'too_large',
  'sha256',
  'aborted',
  'catalog_missing',
  'catalog_unavailable',
  'catalog_chip',
  'catalog_check',
  'offset_unknown',
] as const;
export type FirmwareErrorCode = (typeof FIRMWARE_ERROR_CODES)[number];

export class FirmwareError extends Error {
  override name = 'FirmwareError';
  constructor(
    readonly code: FirmwareErrorCode,
    message: string,
    readonly params: Readonly<Record<string, string | number>> = {},
  ) {
    super(message);
  }
}

export interface ResolveContext {
  /** Chip name reported by the board (`ESP32-S3`...). */
  readonly chip: string;
  readonly flashBytes?: number | undefined;
  readonly catalog: readonly CatalogEntry[];
  readonly signal?: AbortSignal | undefined;
  readonly fetchFn?: typeof fetch;
  /** Overall download progress 0..1. */
  readonly onProgress?: (fraction: number) => void;
  /** Demo mode only: builds the bytes without network (never used for real boards). */
  readonly synthesize?: ((chip: string, id: string) => Uint8Array) | undefined;
}

export interface ResolvedFirmware {
  readonly name: string;
  /** SHA-256 of the main image (the first part when there are several). */
  readonly sha256: string;
  readonly source: HistorySource;
  readonly parts: readonly PlanPart[];
}

const abortError = (): FirmwareError => new FirmwareError('aborted', 'Download cancelled');

interface BodyOptions {
  signal?: AbortSignal | undefined;
  fetchFn?: typeof fetch;
  max?: number;
  onBytes?: (n: number) => void;
}

/** Downloads `address` (https only; direct or through the proxy), refusing anything larger than `max` bytes. */
async function fetchBody(address: string, options: BodyOptions): Promise<Uint8Array> {
  const route = routeFor(address);
  if (route === 'blocked') throw new FirmwareError('blocked_host', `Host not allowed: ${address}`);
  const max = options.max ?? MAX_IMAGE_BYTES;
  const fetchFn = options.fetchFn ?? fetch.bind(globalThis);
  const url = route === 'proxy' ? proxyUrl(address) : address;
  if (options.signal?.aborted) throw abortError();
  let res: Response;
  try {
    res = await fetchFn(url, { ...(options.signal ? { signal: options.signal } : {}), cache: 'no-store', credentials: 'omit', redirect: 'follow' });
  } catch (e) {
    if (options.signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) throw abortError();
    throw new FirmwareError('network', e instanceof Error ? e.message : String(e));
  }
  if (!res.ok) throw new FirmwareError('http', `HTTP ${res.status}`, { status: res.status });
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > max) throw new FirmwareError('too_large', 'File too large', { max });
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > max) {
          await reader.cancel();
          throw new FirmwareError('too_large', 'File too large', { max });
        }
        chunks.push(value);
        options.onBytes?.(received);
      }
    } else {
      const all = new Uint8Array(await res.arrayBuffer());
      if (all.length > max) throw new FirmwareError('too_large', 'File too large', { max });
      chunks.push(all);
      received = all.length;
    }
  } catch (e) {
    if (e instanceof FirmwareError) throw e;
    if (options.signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) throw abortError();
    throw new FirmwareError('network', e instanceof Error ? e.message : String(e));
  }
  const data = new Uint8Array(received);
  let pos = 0;
  for (const c of chunks) {
    data.set(c, pos);
    pos += c.length;
  }
  return data;
}

/** Downloads `address` and verifies its SHA-256 against the recipe. */
export async function fetchVerified(address: string, sha256: string, options: BodyOptions = {}): Promise<Uint8Array> {
  const data = await fetchBody(address, options);
  const actual = await sha256Hex(data);
  if (actual !== sha256.toLowerCase()) throw new FirmwareError('sha256', 'SHA-256 does not match the recipe', { expected: sha256, actual });
  return data;
}

/** Downloads a small text file (a recipe). It is only ever parsed as data, never run. */
export async function fetchPlainText(address: string, options: BodyOptions = {}): Promise<string> {
  const data = await fetchBody(address, { max: 64 * 1024, ...options });
  return new TextDecoder('utf-8', { fatal: false }).decode(data);
}

const baseName = (url: string, fallback: string): string => {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '');
    return last || fallback;
  } catch {
    return fallback;
  }
};

/** Resolves the firmware section of the recipe into flashable parts for ONE chip. Never returns unverified bytes. */
export async function resolveRecipeFirmware(recipe: Recipe, ctx: ResolveContext): Promise<ResolvedFirmware> {
  const fw = recipe.firmware;
  const target = targetFor(ctx.chip, ctx.flashBytes);
  const common = { signal: ctx.signal, ...(ctx.fetchFn ? { fetchFn: ctx.fetchFn } : {}) };

  if ('catalog' in fw) {
    const entry = ctx.catalog.find((e) => e.source.id === fw.catalog);
    if (!entry) throw new FirmwareError('catalog_missing', `Unknown catalog image ${fw.catalog}`, { id: fw.catalog });
    if (entry.source.chip !== ctx.chip) throw new FirmwareError('catalog_chip', 'Image is for another chip', { id: fw.catalog, chip: entry.source.chip });
    if (ctx.synthesize) {
      const data = ctx.synthesize(ctx.chip, fw.catalog);
      ctx.onProgress?.(1);
      return { name: entry.source.file, sha256: await sha256Hex(data), source: 'catalog', parts: [{ name: entry.source.file, offset: entry.source.offset, data }] };
    }
    if (entry.status !== 'ready' || !entry.built) throw new FirmwareError('catalog_unavailable', 'Image not bundled in this build', { id: fw.catalog });
    let data: Uint8Array;
    try {
      data = await fetchCatalogImage(entry, (received, total) => ctx.onProgress?.(total > 0 ? Math.min(1, received / Math.min(total, MAX_CATALOG_IMAGE_BYTES)) : 0), ctx.fetchFn);
    } catch (e) {
      if (ctx.signal?.aborted) throw abortError();
      throw new FirmwareError('network', e instanceof Error ? e.message : String(e));
    }
    const sha256 = await sha256Hex(data);
    const check = checkCatalogBytes(entry, data.length, sha256);
    if (!check.ok) throw new FirmwareError('catalog_check', `Integrity check failed (${check.reason})`, { reason: check.reason });
    return { name: entry.built.file, sha256, source: 'catalog', parts: [{ name: entry.built.file, offset: entry.built.offset, data }] };
  }

  if ('parts' in fw) {
    const parts: PlanPart[] = [];
    let first = '';
    for (let i = 0; i < fw.parts.length; i++) {
      const p = fw.parts[i]!;
      const data = await fetchVerified(p.url, p.sha256, {
        ...common,
        onBytes: () => ctx.onProgress?.((i + 0.5) / fw.parts.length),
      });
      if (i === 0) first = p.sha256;
      parts.push({ name: baseName(p.url, `part-${i + 1}.bin`), offset: p.offset, data });
      ctx.onProgress?.((i + 1) / fw.parts.length);
    }
    return { name: recipe.name, sha256: first, source: 'recipe', parts };
  }

  const address = 'url' in fw ? fw.url : githubAssetUrl(fw.github);
  const data = await fetchVerified(address, fw.sha256, { ...common, onBytes: () => ctx.onProgress?.(0.5) });
  ctx.onProgress?.(1);
  const offset = suggestOffset(data, target);
  if (offset === undefined) throw new FirmwareError('offset_unknown', 'Cannot tell where this image goes');
  const name = 'github' in fw ? fw.github.asset : baseName(address, 'firmware.bin');
  return { name, sha256: fw.sha256, source: 'recipe', parts: [{ name, offset, data }] };
}

export interface ResolvedFile {
  readonly devicePath: string;
  readonly bytes: Uint8Array;
}

/** Downloads and verifies the MicroPython files of the recipe (in order). */
export async function resolveRecipeFiles(recipe: Recipe, ctx: Pick<ResolveContext, 'signal' | 'fetchFn'> & { demoBytes?: ((path: string) => Uint8Array) | undefined }): Promise<ResolvedFile[]> {
  const out: ResolvedFile[] = [];
  for (const f of recipe.files ?? []) {
    if (ctx.demoBytes) {
      out.push({ devicePath: f.devicePath, bytes: ctx.demoBytes(f.devicePath) });
      continue;
    }
    const bytes = await fetchVerified(f.url, f.sha256, { signal: ctx.signal, max: 1024 * 1024, ...(ctx.fetchFn ? { fetchFn: ctx.fetchFn } : {}) });
    out.push({ devicePath: f.devicePath, bytes });
  }
  return out;
}
