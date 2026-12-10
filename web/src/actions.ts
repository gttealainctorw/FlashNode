/** Application logic: glue between the pure modules, the device adapter and the views. */
import {
  checkCatalogBytes,
  entriesForChip,
  fetchCatalogImage,
  loadCatalog,
  parseDeepLink,
  type CatalogEntry,
} from './catalog';
import { Device, errorMessage, type FlashPhase } from './lib/device';
import { classifyError } from './lib/errors';
import { MAX_FLASHER_ARGS_BYTES, mapFlasherFiles, parseFlasherArgs } from './lib/flasherArgs';
import { sha256Hex } from './lib/hash';
import { MAX_IMAGE_BYTES, suggestOffset, validatePlan, type PlanPart } from './lib/image';
import { SerialMonitor } from './lib/monitor';
import { formatOffset, parseOffset } from './lib/offsets';
import { emit, log, monitorRef, state, term, type CustomRow, type Problem } from './store';

export interface DroppedFile {
  readonly file: File;
  /** Relative path inside a dropped/selected folder, or just the file name. */
  readonly path: string;
}

const MAX_ROWS = 16;
let rowSeq = 0;
let planSeq = 0;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ catalog */

export async function initCatalog(): Promise<void> {
  state.catalog = await loadCatalog();
  emit('firmware');
}

function deepLinkEntry(): CatalogEntry | undefined {
  return parseDeepLink(location.hash, state.catalog);
}

/** Picks the catalog entry that matches the connected chip (or switches to custom firmware when none exists). */
function autoSelectFirmware(): void {
  const chip = state.info?.chipName;
  if (!chip) return;
  const matching = entriesForChip(state.catalog, chip);
  const link = deepLinkEntry();
  const chosen = (link && link.source.chip === chip ? link : undefined) ?? matching.find((e) => e.status === 'ready') ?? matching[0];
  if (chosen) {
    state.source = 'catalog';
    if (!state.options.eraseTouched) state.options.eraseAll = true;
    void selectCatalog(chosen.source.id);
  } else {
    setSource('custom');
  }
}

export function setSource(source: 'catalog' | 'custom'): void {
  state.source = source;
  if (!state.options.eraseTouched) state.options.eraseAll = source === 'catalog';
  if (source === 'catalog' && state.info && !state.catalogId) autoSelectFirmware();
  void recomputePlan();
  emit('firmware', 'flash');
}

export async function selectCatalog(id: string): Promise<void> {
  const entry = state.catalog.find((e) => e.source.id === id);
  if (!entry || entry.status !== 'ready' || !entry.built) return;
  if (state.info && entry.source.chip !== state.info.chipName) return;
  state.catalogId = id;
  state.catalogImage = { entryId: id, status: 'loading', received: 0, total: entry.built.size };
  emit('firmware');
  void recomputePlan();
  try {
    const data = await fetchCatalogImage(entry, (received, total) => {
      if (state.catalogImage?.entryId !== id) return;
      state.catalogImage.received = received;
      state.catalogImage.total = total;
      emit('firmware');
    });
    const sha256 = await sha256Hex(data);
    if (state.catalogId !== id) return; // user picked something else meanwhile
    const check = checkCatalogBytes(entry, data.length, sha256);
    if (check.ok) {
      state.catalogImage = { entryId: id, status: 'verified', received: data.length, total: data.length, data, sha256 };
      log.ok(`${entry.source.file}: SHA-256 verified (${sha256})`);
    } else {
      state.catalogImage = {
        entryId: id,
        status: 'failed',
        received: data.length,
        total: data.length,
        sha256,
        failure: { key: `catalog.fail.${check.reason}` },
      };
      log.error(`${entry.source.file}: integrity check failed (${check.reason}); SHA-256 ${sha256}`);
    }
  } catch (e) {
    if (state.catalogId !== id) return;
    state.catalogImage = { entryId: id, status: 'failed', received: 0, total: 0, failure: { key: 'catalog.fail.fetch', params: { error: errorMessage(e) } } };
    log.error(`${entry.source.file}: ${errorMessage(e)}`);
  }
  emit('firmware');
  void recomputePlan();
}

/* ------------------------------------------------------------- custom rows */

function newRow(partial: Partial<CustomRow> & { name: string }): CustomRow {
  return { id: ++rowSeq, size: 0, offsetText: '', loading: false, ...partial };
}

async function loadRowFile(row: CustomRow, file: File): Promise<void> {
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
  emit('rows');
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    row.data = data;
    row.sha256 = await sha256Hex(data);
    if (row.offsetText.trim() === '' && state.info) {
      const suggestion = suggestOffset(data, state.info.target);
      if (suggestion !== undefined) row.offsetText = formatOffset(suggestion);
    }
  } catch (e) {
    row.problem = { key: 'row.unreadable', params: { error: errorMessage(e) } };
  } finally {
    row.loading = false;
  }
}

/** Handles files from a drop, a file picker or a folder picker. */
export async function addFiles(dropped: readonly DroppedFile[]): Promise<void> {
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
        state.rows = [];
        const loads: Promise<void>[] = [];
        for (const m of matches) {
          const row = newRow({ name: m.entry.path, offsetText: formatOffset(m.entry.offset) });
          if (m.status === 'found') {
            const file = binaries[m.fileIndex]!.file;
            loads.push(loadRowFile(row, file));
          } else if (m.status === 'missing') {
            row.missingPath = m.entry.path;
          } else {
            row.missingPath = m.entry.path;
            row.problem = { key: 'row.ambiguous' };
          }
          state.rows.push(row);
        }
        notices.push({ key: 'notice.flasher_loaded', params: { count: parsed.entries.length } });
        state.notices = notices;
        emit('rows');
        await Promise.all(loads);
        emit('rows');
        await recomputePlan();
        return;
      }
    }
  }

  for (const d of binaries) {
    if (state.rows.length >= MAX_ROWS) {
      notices.push({ key: 'notice.too_many_rows', params: { max: MAX_ROWS } });
      break;
    }
    const row = newRow({ name: d.file.name });
    state.rows.push(row);
    await loadRowFile(row, d.file);
  }
  if (binaries.length === 0 && !flasher) notices.push({ key: 'notice.no_files' });
  state.notices = notices;
  emit('rows');
  await recomputePlan();
}

export function addEmptyRow(): void {
  if (state.rows.length >= MAX_ROWS) return;
  state.rows.push(newRow({ name: '' }));
  emit('rows');
  void recomputePlan();
}

export async function setRowFile(id: number, file: File): Promise<void> {
  const row = state.rows.find((r) => r.id === id);
  if (!row) return;
  await loadRowFile(row, file);
  emit('rows');
  await recomputePlan();
}

export function setRowOffset(id: number, text: string): void {
  const row = state.rows.find((r) => r.id === id);
  if (!row) return;
  row.offsetText = text;
  void recomputePlan();
}

export function removeRow(id: number): void {
  state.rows = state.rows.filter((r) => r.id !== id);
  emit('rows');
  void recomputePlan();
}

export function clearRows(): void {
  state.rows = [];
  state.notices = [];
  emit('rows');
  void recomputePlan();
}

/* -------------------------------------------------------------------- plan */

export async function recomputePlan(): Promise<void> {
  const seq = ++planSeq;
  // Choosing different firmware invalidates a previous success / error screen.
  if (!state.flash.running && (state.flash.done || state.flash.error)) {
    state.flash = { running: false, phase: 'idle', overall: 0, parts: [], done: false };
    emit('flash');
  }
  const target = state.info?.target;
  const problems: Problem[] = [];
  const parts: PlanPart[] = [];
  const hashes: string[] = [];
  let pending = false;

  if (!target) {
    state.plan = { parts: [], hashes: [], report: null, problems: [], ready: false };
    emit('plan');
    return;
  }

  if (state.source === 'catalog') {
    const entry = state.catalog.find((e) => e.source.id === state.catalogId);
    const img = state.catalogImage;
    if (!entry || entry.status !== 'ready') problems.push({ key: 'plan.no_catalog_entry' });
    else if (!img || img.status === 'loading') pending = true;
    else if (img.status === 'failed') problems.push(img.failure ?? { key: 'catalog.fail.fetch', params: { error: '' } });
    else if (img.data && img.sha256) {
      parts.push({ name: entry.source.file, offset: entry.source.offset, data: img.data });
      hashes.push(img.sha256);
    }
  } else {
    for (const row of state.rows) {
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

  const report = parts.length > 0 || state.source === 'custom' ? validatePlan(parts, target) : null;
  if (seq !== planSeq) return;
  const ready = !pending && problems.length === 0 && parts.length > 0 && report !== null && report.ok;
  state.plan = { parts, hashes, report, problems, ready };
  emit('plan', 'flash');
}

/* ----------------------------------------------------------------- connect */

function problemFromError(e: unknown, fallback = 'error.unknown'): Problem {
  const kind = classifyError(e);
  return { key: kind === 'unknown' ? fallback : `error.${kind}`, params: { error: errorMessage(e) } };
}

export async function connectBoard(): Promise<void> {
  if (state.connecting || state.flash.running) return;
  let port: SerialPort;
  try {
    port = await Device.requestPort();
  } catch (e) {
    if (classifyError(e) !== 'cancelled') {
      state.connectError = problemFromError(e);
      emit('board');
    }
    return;
  }
  await closeMonitor();
  if (state.device) await state.device.release();
  state.device = new Device(port, log);
  await connectExisting();
}

/** (Re)connects esptool-js to the already selected port and reads the board information. */
export async function connectExisting(): Promise<void> {
  const device = state.device;
  if (!device) return;
  await closeMonitor(); // esptool-js needs the port to itself
  state.connecting = true;
  state.connectError = undefined;
  emit('board');
  try {
    log.info('--- connecting ---');
    state.info = await device.connect(state.options.baud);
    log.ok(`Connected: ${state.info.description}`);
    state.catalogId = undefined;
    state.catalogImage = undefined;
    state.flash = { running: false, phase: 'idle', overall: 0, parts: [], done: false };
    autoSelectFirmware();
  } catch (e) {
    state.info = undefined;
    state.connectError = problemFromError(e, 'error.connect');
    log.error(errorMessage(e));
  } finally {
    state.connecting = false;
    emit('board', 'firmware', 'flash', 'monitor');
    void recomputePlan();
  }
}

export async function disconnectBoard(): Promise<void> {
  await closeMonitor();
  if (state.device) await state.device.release();
  state.device = undefined;
  state.info = undefined;
  state.connectError = undefined;
  state.catalogImage = undefined;
  state.catalogId = undefined;
  state.flash = { running: false, phase: 'idle', overall: 0, parts: [], done: false };
  log.info('--- disconnected ---');
  void recomputePlan();
  emit('board', 'firmware', 'flash', 'monitor');
}

export function handlePortLost(port: EventTarget | null): void {
  if (!state.device || state.device.port !== port) return;
  log.error('The board was unplugged.');
  void closeMonitor();
  state.device = undefined;
  state.info = undefined;
  state.connectError = { key: 'error.lost' };
  if (state.flash.running) state.flash.error = { key: 'error.lost' };
  void recomputePlan();
  emit('board', 'firmware', 'flash', 'monitor');
}

/* ------------------------------------------------------------------- flash */

export function setBaud(baud: number): void {
  state.options.baud = baud;
  emit('flash');
}

export function setEraseAll(value: boolean): void {
  state.options.eraseAll = value;
  state.options.eraseTouched = true;
  emit('flash');
}

function overallFraction(): number {
  const sizes = state.plan.parts.map((p) => p.data.length);
  const total = sizes.reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  return sizes.reduce((sum, size, i) => sum + size * (state.flash.parts[i] ?? 0), 0) / total;
}

export function isBusy(): boolean {
  return state.flash.running || state.connecting;
}

export async function startFlash(): Promise<void> {
  const { device, info, plan } = state;
  if (!device || !info || !plan.ready || state.flash.running) return;

  // Last gate before any byte is written: the plan must still hash to what was verified.
  const parts = plan.parts;
  for (let i = 0; i < parts.length; i++) {
    const now = await sha256Hex(parts[i]!.data);
    if (now !== plan.hashes[i]) {
      state.flash = { running: false, phase: 'idle', overall: 0, parts: [], done: false, error: { key: 'flash.hash_changed' } };
      emit('flash');
      return;
    }
  }
  if (state.source === 'catalog') {
    const entry = state.catalog.find((e) => e.source.id === state.catalogId);
    const check = entry ? checkCatalogBytes(entry, parts[0]!.data.length, plan.hashes[0]!) : { ok: false as const };
    if (!check.ok) {
      state.flash = { running: false, phase: 'idle', overall: 0, parts: [], done: false, error: { key: 'flash.hash_changed' } };
      emit('flash');
      return;
    }
  }

  await closeMonitor();
  state.flash = { running: true, phase: 'connect', overall: 0, parts: parts.map(() => 0), done: false };
  emit('flash', 'monitor');
  const onUnload = (e: BeforeUnloadEvent): void => e.preventDefault();
  window.addEventListener('beforeunload', onUnload);
  const kind = state.source;
  log.info(`--- flashing ${parts.map((p) => `${p.name}@${formatOffset(p.offset)}`).join(', ')} ---`);
  try {
    await device.flash(
      parts,
      { eraseAll: state.options.eraseAll, baud: state.options.baud },
      {
        onPhase: (phase: FlashPhase) => {
          state.flash.phase = phase;
          log.info(`phase: ${phase}`);
          emit('progress');
        },
        onProgress: (index, fraction) => {
          state.flash.parts[index] = fraction;
          state.flash.overall = overallFraction();
          emit('progress');
        },
      },
    );
    state.flash.running = false;
    state.flash.done = true;
    state.flash.doneKind = kind;
    state.flash.overall = 1;
    state.flash.phase = 'idle';
    log.ok('Flashing finished and verified. Board reset.');
  } catch (e) {
    state.flash.running = false;
    state.flash.phase = 'idle';
    state.flash.error = problemFromError(e, 'flash.failed_msg');
    log.error(`Flashing failed: ${errorMessage(e)}`);
    await device.release();
  } finally {
    window.removeEventListener('beforeunload', onUnload);
  }
  emit('flash', 'progress', 'monitor');
  if (state.flash.done) {
    await sleep(300);
    await openMonitor();
  }
}

/* ----------------------------------------------------------------- monitor */

export async function openMonitor(requestNewPort = false): Promise<void> {
  if (state.monitor.status !== 'closed' || state.flash.running) return;
  state.monitor = { status: 'opening' };
  emit('monitor');
  try {
    let port = state.device?.port;
    if (!port || requestNewPort) {
      port = await Device.requestPort();
      if (state.device) {
        await state.device.release();
        state.device.port = port;
      } else {
        state.device = new Device(port, log);
      }
    } else {
      await state.device?.release();
    }
    await sleep(150);
    term.clear();
    const monitor = new SerialMonitor(
      port,
      (text) => {
        term.write(text);
        emit('monitor-data');
      },
      (error) => {
        monitorRef.current = undefined;
        state.monitor = { status: 'closed', ...(error ? { error: { key: 'monitor.lost' } } : {}) };
        emit('monitor');
      },
    );
    await monitor.open(115200);
    monitorRef.current = monitor;
    state.monitor = { status: 'open' };
    log.info('--- serial monitor opened (115200 baud) ---');
  } catch (e) {
    monitorRef.current = undefined;
    state.monitor = classifyError(e) === 'cancelled' ? { status: 'closed' } : { status: 'closed', error: { key: 'monitor.open_failed', params: { error: errorMessage(e) } } };
  }
  emit('monitor');
}

export async function closeMonitor(): Promise<void> {
  const monitor = monitorRef.current;
  monitorRef.current = undefined;
  if (monitor) {
    await monitor.close();
    log.info('--- serial monitor closed ---');
  }
  if (state.monitor.status !== 'closed') {
    state.monitor = { status: 'closed' };
    emit('monitor');
  }
}

export async function sendToMonitor(text: string): Promise<void> {
  try {
    await monitorRef.current?.write(text);
  } catch (e) {
    log.error(`Serial write failed: ${errorMessage(e)}`);
  }
}

export async function resetFromMonitor(): Promise<void> {
  try {
    await monitorRef.current?.resetBoard();
  } catch (e) {
    log.error(`Reset failed: ${errorMessage(e)}`);
  }
}
