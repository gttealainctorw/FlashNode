/**
 * State and actions of the flashing workflow: firmware choice (catalog / custom files / build folder), the
 * validated plan, options, and running a flash on a `Session`. Ported from the old `actions.ts`; the pure
 * parts (validation, catalog checks, flasher_args) live in `lib/`.
 */
import { checkCatalogBytes, entriesForChip, fetchCatalogImage, loadCatalog, parseDeepLink, type CatalogEntry } from '../lib/catalog';
import { DEFAULT_BAUD } from '../lib/baud';
import type { DroppedFile } from '../lib/drop';
import { downloadBlob, downloadText } from '../lib/download';
import { classifyError, errorMessage } from '../lib/errors';
import { MAX_FLASHER_ARGS_BYTES, mapFlasherFiles, parseFlasherArgs } from '../lib/flasherArgs';
import { sha256Hex } from '../lib/hash';
import { MAX_IMAGE_BYTES, suggestOffset, validatePlan, type PlanPart, type PlanReport } from '../lib/image';
import { formatOffset, parseOffset } from '../lib/offsets';
import { backupFileName, logFileName, offsetSummary, recordsToCsv, reportFileName, type JobRecord } from '../lib/report';
import { SessionError, type FlashResult, type Session } from '../lib/session';
import { announcer } from './announce.svelte';
import { t } from './i18n.svelte';
import { monitorFor } from './monitor.svelte';
import { manager } from './sessions.svelte';
import { toasts } from '../design/toast.svelte';

/** A translatable message with parameters (never pre-rendered text, so it follows language changes). */
export interface Problem {
  readonly key: string;
  readonly params?: Record<string, string | number>;
}

export interface CustomRow {
  readonly id: number;
  name: string;
  size: number;
  offsetText: string;
  data?: Uint8Array;
  sha256?: string;
  loading: boolean;
  /** Path expected by flasher_args.json but not provided yet. */
  missingPath?: string;
  problem?: Problem;
}

export interface CatalogImageState {
  entryId: string;
  status: 'loading' | 'verified' | 'failed';
  received: number;
  total: number;
  data?: Uint8Array;
  sha256?: string;
  failure?: Problem;
}

export interface PlanState {
  parts: PlanPart[];
  hashes: string[];
  report: PlanReport | null;
  problems: Problem[];
  ready: boolean;
}

export interface RunOutcome {
  readonly ok: boolean;
  readonly cancelled: boolean;
  readonly kind: 'catalog' | 'custom';
  readonly error?: Problem;
  readonly baud: number;
  readonly backupBytes?: number;
  readonly fileNames: string[];
}

export type Intent = 'mpy' | 'custom' | undefined;

export const MAX_ROWS = 16;
let rowSeq = 0;
let planSeq = 0;

export const fw = $state({
  catalog: [] as CatalogEntry[],
  catalogLoaded: false,
  source: 'catalog' as 'catalog' | 'custom',
  catalogId: undefined as string | undefined,
  catalogImage: undefined as CatalogImageState | undefined,
  rows: [] as CustomRow[],
  notices: [] as Problem[],
  plan: { parts: [], hashes: [], report: null, problems: [], ready: false } as PlanState,
  options: { eraseAll: true, eraseTouched: false, baud: DEFAULT_BAUD as number, backup: false },
  /** Last outcome per board id. */
  runs: {} as Record<string, RunOutcome | undefined>,
  /** What the user chose on the landing screen. */
  intent: undefined as Intent,
  /** Workshop mode (this session only): detect, flash, repeat on the next board without extra clicks. */
  workshop: false,
  workshopCount: 0,
  /** Rows of the CSV report for this browser session. */
  jobs: [] as JobRecord[],
  /** Set when the connect dialog / landing reported a problem that is not tied to a board. */
  connectProblem: undefined as Problem | undefined,
});

/* ------------------------------------------------------------------ helpers */

const target = () => manager.active?.info?.target;

export function problemFromError(e: unknown, fallback = 'error.unknown'): Problem {
  if (e instanceof SessionError && e.code === 'backup_size_unknown') return { key: 'backup.size_unknown' };
  const kind = classifyError(e);
  return { key: kind === 'unknown' ? fallback : `error.${kind}`, params: { error: errorMessage(e) } };
}

/* ------------------------------------------------------------------ catalog */

export async function initCatalog(): Promise<void> {
  fw.catalog = await loadCatalog();
  fw.catalogLoaded = true;
}

function deepLinkEntry(): CatalogEntry | undefined {
  return parseDeepLink(typeof location === 'undefined' ? '' : location.hash, fw.catalog);
}

/** Picks the catalog entry that matches the connected chip (or switches to custom firmware when none exists). */
async function autoSelectFirmware(): Promise<void> {
  const chip = manager.active?.info?.chipName;
  if (!chip) return;
  if (fw.intent === 'custom') {
    setSource('custom');
    return;
  }
  const matching = entriesForChip(fw.catalog, chip);
  const link = deepLinkEntry();
  const chosen = (link && link.source.chip === chip ? link : undefined) ?? matching.find((e) => e.status === 'ready') ?? matching[0];
  if (chosen) {
    fw.source = 'catalog';
    if (!fw.options.eraseTouched) fw.options.eraseAll = true;
    await selectCatalog(chosen.source.id);
  } else {
    setSource('custom');
  }
}

export function setSource(source: 'catalog' | 'custom'): void {
  fw.source = source;
  if (!fw.options.eraseTouched) fw.options.eraseAll = source === 'catalog';
  if (source === 'catalog' && manager.active?.info && !fw.catalogId) void autoSelectFirmware();
  void recomputePlan();
}

export async function selectCatalog(id: string): Promise<void> {
  const entry = fw.catalog.find((e) => e.source.id === id);
  if (!entry || entry.status !== 'ready' || !entry.built) return;
  const chip = manager.active?.info?.chipName;
  if (chip && entry.source.chip !== chip) return;
  fw.catalogId = id;
  fw.catalogImage = { entryId: id, status: 'loading', received: 0, total: entry.built.size };
  void recomputePlan();
  const log = manager.active?.log;
  try {
    const data = await fetchCatalogImage(entry, (received, total) => {
      if (fw.catalogImage?.entryId !== id) return;
      fw.catalogImage.received = received;
      fw.catalogImage.total = total;
    });
    const sha256 = await sha256Hex(data);
    if (fw.catalogId !== id) return; // the user picked something else meanwhile
    const check = checkCatalogBytes(entry, data.length, sha256);
    if (check.ok) {
      fw.catalogImage = { entryId: id, status: 'verified', received: data.length, total: data.length, data, sha256 };
      log?.ok(`${entry.source.file}: SHA-256 verified (${sha256})`);
    } else {
      fw.catalogImage = { entryId: id, status: 'failed', received: data.length, total: data.length, sha256, failure: { key: `catalog.fail.${check.reason}` } };
      log?.error(`${entry.source.file}: integrity check failed (${check.reason}); SHA-256 ${sha256}`);
    }
  } catch (e) {
    if (fw.catalogId !== id) return;
    fw.catalogImage = { entryId: id, status: 'failed', received: 0, total: 0, failure: { key: 'catalog.fail.fetch', params: { error: errorMessage(e) } } };
    log?.error(`${entry.source.file}: ${errorMessage(e)}`);
  }
  await recomputePlan();
}

/* -------------------------------------------------------------- custom rows */

function newRow(partial: Partial<CustomRow> & { name: string }): CustomRow {
  return { id: ++rowSeq, size: 0, offsetText: '', loading: false, ...partial };
}

function rowById(id: number): CustomRow | undefined {
  return fw.rows.find((r) => r.id === id);
}

async function loadRowFile(id: number, file: File): Promise<void> {
  const row = rowById(id);
  if (!row) return;
  row.name = file.name;
  row.size = file.size;
  delete row.missingPath;
  delete row.problem;
  delete row.data;
  delete row.sha256;
  if (file.size > MAX_IMAGE_BYTES) {
    row.problem = { key: 'issue.too_large', params: { max: MAX_IMAGE_BYTES } };
    return;
  }
  row.loading = true;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const sha256 = await sha256Hex(data);
    const current = rowById(id);
    if (!current) return;
    current.data = data;
    current.sha256 = sha256;
    const info = manager.active?.info;
    if (current.offsetText.trim() === '' && info) {
      const suggestion = suggestOffset(data, info.target);
      if (suggestion !== undefined) current.offsetText = formatOffset(suggestion);
    }
  } catch (e) {
    const current = rowById(id);
    if (current) current.problem = { key: 'row.unreadable', params: { error: errorMessage(e) } };
  } finally {
    const current = rowById(id);
    if (current) current.loading = false;
  }
}

/** Handles files from a drop, a file picker or a folder picker. */
export async function addFiles(dropped: readonly DroppedFile[]): Promise<void> {
  fw.source = 'custom';
  const notices: Problem[] = [];
  const isFlasherArgs = (d: DroppedFile): boolean => /(^|\/)flasher_args[^/]*\.json$/i.test(d.path);
  const flasher = dropped.find(isFlasherArgs);
  const binaries = dropped.filter((d) => !isFlasherArgs(d) && !/\.(json|txt|md|elf|map|csv)$/i.test(d.file.name) && !d.file.name.startsWith('.'));

  if (flasher) {
    if (flasher.file.size > MAX_FLASHER_ARGS_BYTES) {
      notices.push({ key: 'notice.flasher_big' });
    } else {
      const parsed = parseFlasherArgs(await flasher.file.text());
      if (!parsed.ok) {
        notices.push({ key: `notice.flasher_${parsed.error}` });
      } else {
        for (const r of parsed.rejected) notices.push({ key: `notice.flasher_rejected_${r.reason}`, params: { key: r.key } });
        const matches = mapFlasherFiles(parsed.entries, binaries.map((b) => b.path));
        fw.rows = [];
        const loads: Promise<void>[] = [];
        for (const m of matches) {
          const row = newRow({ name: m.entry.path, offsetText: formatOffset(m.entry.offset) });
          if (m.status === 'found') {
            row.loading = true;
            fw.rows.push(row);
            loads.push(loadRowFile(row.id, binaries[m.fileIndex]!.file));
            continue;
          }
          row.missingPath = m.entry.path;
          if (m.status === 'ambiguous') row.problem = { key: 'row.ambiguous' };
          fw.rows.push(row);
        }
        notices.push({ key: 'notice.flasher_loaded', params: { count: parsed.entries.length } });
        fw.notices = notices;
        await Promise.all(loads);
        await recomputePlan();
        return;
      }
    }
  }

  for (const d of binaries) {
    if (fw.rows.length >= MAX_ROWS) {
      notices.push({ key: 'notice.too_many_rows', params: { max: MAX_ROWS } });
      break;
    }
    const row = newRow({ name: d.file.name });
    fw.rows.push(row);
    await loadRowFile(row.id, d.file);
  }
  if (binaries.length === 0 && !flasher) notices.push({ key: 'notice.no_files' });
  fw.notices = notices;
  await recomputePlan();
}

export function addEmptyRow(): void {
  if (fw.rows.length >= MAX_ROWS) return;
  fw.rows.push(newRow({ name: '' }));
  void recomputePlan();
}

export async function setRowFile(id: number, file: File): Promise<void> {
  await loadRowFile(id, file);
  await recomputePlan();
}

export function setRowOffset(id: number, text: string): void {
  const row = rowById(id);
  if (!row) return;
  row.offsetText = text;
  void recomputePlan();
}

export function removeRow(id: number): void {
  fw.rows = fw.rows.filter((r) => r.id !== id);
  void recomputePlan();
}

export function clearRows(): void {
  fw.rows = [];
  fw.notices = [];
  void recomputePlan();
}

/* -------------------------------------------------------------------- plan */

export async function recomputePlan(): Promise<void> {
  const seq = ++planSeq;
  const tgt = target();
  const problems: Problem[] = [];
  const parts: PlanPart[] = [];
  const hashes: string[] = [];
  let pending = false;

  if (!tgt) {
    fw.plan = { parts: [], hashes: [], report: null, problems: [], ready: false };
    return;
  }

  if (fw.source === 'catalog') {
    const entry = fw.catalog.find((e) => e.source.id === fw.catalogId);
    const img = fw.catalogImage;
    if (!entry || entry.status !== 'ready') problems.push({ key: 'plan.no_catalog_entry' });
    else if (!img || img.status === 'loading') pending = true;
    else if (img.status === 'failed') problems.push(img.failure ?? { key: 'catalog.fail.fetch', params: { error: '' } });
    else if (img.data && img.sha256) {
      parts.push({ name: entry.source.file, offset: entry.source.offset, data: img.data });
      hashes.push(img.sha256);
    }
  } else {
    for (const row of fw.rows) {
      const label = row.name || '?';
      if (row.loading) {
        pending = true;
        continue;
      }
      if (row.problem) {
        problems.push({ key: row.problem.key, params: { name: label, ...(row.problem.params ?? {}) } });
        continue;
      }
      if (row.missingPath) {
        problems.push({ key: 'row.missing', params: { name: row.missingPath } });
        continue;
      }
      if (!row.data || !row.sha256) {
        problems.push({ key: 'row.no_file' });
        continue;
      }
      const offset = parseOffset(row.offsetText);
      if (!offset.ok) {
        problems.push({ key: `row.offset_${offset.reason}`, params: { name: label } });
        continue;
      }
      parts.push({ name: label, offset: offset.value, data: row.data });
      hashes.push(row.sha256);
    }
  }

  const report = parts.length > 0 || fw.source === 'custom' ? validatePlan(parts, tgt) : null;
  if (seq !== planSeq) return;
  const ready = !pending && problems.length === 0 && parts.length > 0 && report !== null && report.ok;
  fw.plan = { parts, hashes, report, problems, ready };
}

/* --------------------------------------------------------------- connecting */

/** Opens the browser's port chooser, adds the board and prepares the firmware choice. Needs a user gesture. */
export async function connectBoard(): Promise<Session | undefined> {
  fw.connectProblem = undefined;
  try {
    const session = await manager.connect({ baud: fw.options.baud });
    return session;
  } catch (e) {
    if (classifyError(e) !== 'cancelled') fw.connectProblem = problemFromError(e);
    return undefined;
  }
}

export async function connectDemo(options: { chip: string; failure?: 'none' | 'connect' | 'midway' | 'verify' | 'fast-baud' }): Promise<Session> {
  fw.connectProblem = undefined;
  return manager.connectSimulated({ chip: options.chip, failure: options.failure ?? 'none' }, { baud: fw.options.baud });
}

let lastHandled = '';

/** React to the active board becoming ready (new board, re-detect). */
async function onBoardReady(session: Session): Promise<void> {
  const key = `${session.id}:${session.info?.mac ?? ''}:${session.info?.chipName ?? ''}`;
  fw.catalogId = undefined;
  fw.catalogImage = undefined;
  await recomputePlan();
  await autoSelectFirmware();
  await recomputePlan();
  if (fw.workshop) {
    // Workshop mode keeps the list short: boards that are already finished make room for the next one.
    for (const other of manager.sessions) if (other !== session && fw.runs[other.id]) void manager.remove(other.id);
  }
  if (fw.workshop && lastHandled !== key && fw.plan.ready && !session.busy) {
    lastHandled = key;
    void startFlash(session);
  }
  lastHandled = key;
}

manager.subscribe((event) => {
  if (event.type === 'active') {
    const s = manager.active;
    if (s?.info) void onBoardReady(s);
    else void recomputePlan();
  } else if (event.type === 'sessions') {
    if (manager.sessions.length === 0) void recomputePlan();
  } else if (event.type === 'session' && event.event.type === 'info' && event.session === manager.active) {
    if (event.event.info) void onBoardReady(event.session);
  } else if (event.type === 'session' && event.event.type === 'lost') {
    announcer.say(t('error.lost'));
    toasts.push(t('error.lost'), 'err');
  }
});

/* ------------------------------------------------------------------- flash */

export function setBaud(baud: number): void {
  fw.options.baud = baud;
}

export function setEraseAll(value: boolean): void {
  fw.options.eraseAll = value;
  fw.options.eraseTouched = true;
}

export function setBackup(value: boolean): void {
  fw.options.backup = value;
}

export function clearRun(sessionId: string): void {
  delete fw.runs[sessionId];
}

export async function startFlash(session: Session | undefined = manager.active): Promise<FlashResult | undefined> {
  if (!session?.info || !fw.plan.ready || session.busy) return undefined;
  const plan = fw.plan;
  const parts = plan.parts;
  const kind = fw.source;
  const fileNames = parts.map((p) => p.name);
  delete fw.runs[session.id];

  // Last gate before any byte is written: the plan must still hash to what was verified.
  for (let i = 0; i < parts.length; i++) {
    if ((await sha256Hex(parts[i]!.data)) !== plan.hashes[i]) return fail(session, { key: 'flash.hash_changed' }, kind, fileNames);
  }
  if (kind === 'catalog') {
    const entry = fw.catalog.find((e) => e.source.id === fw.catalogId);
    const check = entry ? checkCatalogBytes(entry, parts[0]!.data.length, plan.hashes[0]!) : { ok: false as const };
    if (!check.ok) return fail(session, { key: 'flash.hash_changed' }, kind, fileNames);
  }

  const onUnload = (e: BeforeUnloadEvent): void => e.preventDefault();
  window.addEventListener('beforeunload', onUnload);
  announcer.say(t('flash.running'));
  let backupSaved = false;
  try {
    const result = await session.flash(parts, {
      eraseAll: fw.options.eraseAll,
      baud: fw.options.baud,
      backup: fw.options.backup,
      onBackup: (data, i) => {
        downloadBlob(new Blob([data as BlobPart], { type: 'application/octet-stream' }), backupFileName(i.mac, new Date()));
        backupSaved = true;
      },
    });
    const outcome: RunOutcome = {
      ok: result.ok,
      cancelled: result.cancelled,
      kind,
      baud: result.baud,
      fileNames,
      ...(result.backupBytes !== undefined ? { backupBytes: result.backupBytes } : {}),
      ...(!result.ok && !result.cancelled ? { error: problemFromError(result.error, 'flash.failed_msg') } : {}),
    };
    fw.runs[session.id] = outcome;
    recordJob(session, parts, hashesOf(plan), result);
    if (result.ok) {
      announcer.say(t(kind === 'catalog' ? 'flash.done.catalog' : 'flash.done.custom'));
      toasts.push(t('flash.done.title'), 'ok');
      if (backupSaved) toasts.push(t('backup.saved'), 'info');
      fw.workshopCount += fw.workshop ? 1 : 0;
      // Catch the boot output of the new firmware.
      setTimeout(() => void monitorFor(session).open(), 300);
    } else if (result.cancelled) {
      announcer.say(t('flash.cancelled'));
      toasts.push(t('flash.cancelled'), 'warn');
    } else {
      announcer.say(t('flash.failed'));
      toasts.push(t('flash.failed'), 'err');
    }
    return result;
  } finally {
    window.removeEventListener('beforeunload', onUnload);
  }
}

function hashesOf(plan: PlanState): string[] {
  return plan.hashes;
}

function fail(session: Session, error: Problem, kind: 'catalog' | 'custom', fileNames: string[]): undefined {
  fw.runs[session.id] = { ok: false, cancelled: false, kind, error, baud: fw.options.baud, fileNames };
  return undefined;
}

export function cancelFlash(session: Session | undefined = manager.active): void {
  session?.cancel();
}

/* --------------------------------------------------------------- reporting */

function recordJob(session: Session, parts: readonly PlanPart[], hashes: readonly string[], result: FlashResult): void {
  const info = session.info;
  fw.jobs.push({
    timestamp: new Date().toISOString(),
    port: session.portLabel,
    chip: info?.chipName ?? '',
    mac: info?.mac ?? '',
    firmwareName: parts.map((p) => p.name).join(' + '),
    firmwareSha256: hashes.join(' + '),
    offsetSummary: offsetSummary(parts),
    baud: result.baud,
    result: result.ok ? 'ok' : result.cancelled ? 'cancelled' : 'failed',
    error: result.ok || result.cancelled ? '' : errorMessage(result.error),
  });
}

export function exportReport(): void {
  downloadText(recordsToCsv(fw.jobs), reportFileName(new Date()), 'text/csv;charset=utf-8');
}

export function exportLog(session: Session | undefined = manager.active): void {
  if (session) downloadText(session.log.toText(), logFileName(new Date()));
}

/* ----------------------------------------------------------- workshop mode */

export function setWorkshop(on: boolean): void {
  fw.workshop = on;
  fw.workshopCount = 0;
  manager.watchPorts(on, { baud: fw.options.baud });
}
