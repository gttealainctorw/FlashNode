/**
 * Classroom state: one recipe, many boards. Svelte bridge for the framework-free `lib/fleet` logic.
 *
 * - `fleet` is the reactive state the Classroom panel renders; `classroom` (ClassroomSession) and `runner`
 *   (FleetRunner) are plain objects that notify through `rev`.
 * - `runOne` below is the per-board job the orchestrator schedules. The Flash tab's `startFlash` works on the
 *   global plan of the ACTIVE board, so it cannot be reused per session; this module therefore builds its own job from
 *   the public session API only (`session.flash`, `session.withRaw`, `session.cancel`).
 * - A recipe that comes from outside (file, paste, link, URL, imported session) is held in `fleet.pending` until the
 *   person confirms the trust summary; nothing runs before that.
 */
import { toasts } from '../design/toast.svelte';
import type { FlashTarget, TargetOutcome } from '../lib/contracts';
import { downloadBlob, downloadText } from '../lib/download';
import { classifyError } from '../lib/errors';
import { loadCatalog, type CatalogEntry } from '../lib/catalog';
import {
  attachFleetToClassroom,
  buildTrustSummary,
  classroomRowsToCsv,
  ClassroomSession,
  csvBlob,
  demoFileBytes,
  demoMergedImage,
  demoRecipe,
  FirmwareError,
  fetchPlainText,
  FleetRunner,
  parseRecipeText,
  recipeAllowsChip,
  recipeFingerprint,
  recordFromOutcome,
  resolveRecipeFiles,
  resolveRecipeFirmware,
  validateRecipe,
  type ClassroomBoard,
  type ClassroomReportRow,
  type FleetEvent,
  type FleetSummary,
  type HistorySource,
  type Recipe,
  type RecipeIssue,
  type ReportFn,
  type TestSummary,
  type TrustSummary,
} from '../lib/fleet';
import { DEFAULT_BAUD } from '../lib/baud';
import { validatePlan } from '../lib/image';
import { runBoardTest, MicroPythonSimulator, RawRepl, DeviceFiles, saveWifiConfig } from '../lib/mpy';
import { SessionError, type Session } from '../lib/session';
import { stampForFile } from '../lib/report';
import { problemText } from '../panels/flash/format';
import { announcer } from './announce.svelte';
import { problemFromError } from './flash.svelte';
import { recordHistory } from './history.svelte';
import { t } from './i18n.svelte';
import { manager } from './sessions.svelte';

/* ------------------------------------------------------------------ types */

export type RecipeOrigin = 'file' | 'paste' | 'link' | 'url' | 'session' | 'editor' | 'demo';

export interface PendingRecipe {
  readonly recipe: Recipe;
  readonly fingerprint: string;
  readonly summary: TrustSummary;
  readonly origin: RecipeOrigin;
}

export type LoadFailure =
  | { readonly kind: 'issues'; readonly issues: readonly RecipeIssue[] }
  | { readonly kind: 'payload'; readonly reason: string }
  | { readonly kind: 'fetch'; readonly code: string }
  | { readonly kind: 'session'; readonly reason: string };

export interface BoardProgress {
  readonly fraction: number;
  readonly phase?: string;
  /** Machine code of the current step (`connect`, `erase`, `write`...). */
  readonly step?: string;
}

export interface BoardView {
  readonly board: ClassroomBoard;
  readonly connected: boolean;
  readonly fraction: number;
  readonly step: string | undefined;
  readonly elapsedMs: number | undefined;
  readonly stuck: boolean;
}

const STUCK_MS = 90_000;

/* ------------------------------------------------------------------ state */

export const fleet = $state({
  recipe: undefined as Recipe | undefined,
  fingerprint: undefined as string | undefined,
  /** True once the person confirmed the trust summary of `recipe`. Only a confirmed recipe can run. */
  confirmed: false,
  pending: undefined as PendingRecipe | undefined,
  failure: undefined as LoadFailure | undefined,
  loading: false,
  concurrency: 2,
  running: false,
  demo: false,
  /** Bumps whenever the classroom, the runner or the boards change. Read it to re-render. */
  rev: 0,
  /** Wall clock, ticked once per second while the panel is open (elapsed time, stuck boards). */
  now: Date.now(),
  progress: {} as Record<string, BoardProgress | undefined>,
  summary: undefined as FleetSummary | undefined,
  wifiSsid: '',
  wifiReady: false,
  baud: DEFAULT_BAUD as number,
  catalog: [] as CatalogEntry[],
  /** Link of the recipe that was proposed from a URL/link, for display only. */
  incomingUrl: undefined as string | undefined,
});

let classroom = new ClassroomSession({ name: 'Aula' });
let detachFleet: (() => void) | undefined;
let detachMine: (() => void) | undefined;
let detachClassroom: (() => void) | undefined;
let boardSeq = 0;
/** Wi-Fi password: kept only here (never in reactive state, never exported, never stored). */
let wifiPassword = '';
const metaOf = new Map<string, JobMeta>();
const firmwareCache = new Map<string, Promise<Awaited<ReturnType<typeof resolveRecipeFirmware>>>>();
const testSummaries = new Map<string, TestSummary>();
let abort: AbortController | undefined;
let ticker: ReturnType<typeof setInterval> | undefined;
let started = false;

interface JobMeta {
  startedAt: number;
  name: string;
  sha256: string | undefined;
  source: HistorySource;
}

const bump = (): void => {
  fleet.rev++;
};

/* ------------------------------------------------------------------ runner */

const runner = new FleetRunner((target, signal, report) => runOne(target, signal, report), { concurrency: 2 });

function onFleetEvent(event: FleetEvent): void {
  if (event.type === 'run-started') {
    fleet.summary = runner.summary;
  } else if (event.type === 'progress' || event.type === 'started') {
    const s = event.status;
    fleet.progress[s.target.id] = { fraction: s.fraction, ...(s.phase ? { phase: s.phase } : {}), ...(s.message ? { step: s.message } : {}) };
  } else if (event.type === 'finished') {
    const s = event.status;
    const outcome = s.outcome;
    if (outcome?.status === 'ok') {
      const test = testSummaries.get(s.target.id);
      if (test) classroom.complete(s.target.id, { testSummary: test });
    }
    delete fleet.progress[s.target.id];
    void recordTarget(s.target, outcome);
  } else if (event.type === 'run-finished') {
    fleet.summary = event.summary;
    fleet.running = false;
    abort = undefined;
    const { ok, failed, total } = event.summary;
    announcer.say(t('fleet.run.finished_live', { ok, total, failed }));
    if (total > 0) toasts.push(t('fleet.run.finished', { ok, total }), failed > 0 ? 'warn' : 'ok');
  }
  bump();
}

async function recordTarget(target: FlashTarget, outcome: TargetOutcome | undefined): Promise<void> {
  const meta = metaOf.get(target.id);
  if (!outcome || !meta) return;
  const test = testSummaries.get(target.id);
  const fingerprint = fleet.fingerprint;
  try {
    await recordHistory(
      recordFromOutcome({
        target,
        outcome,
        firmwareName: meta.name,
        ...(meta.sha256 ? { firmwareSha256: meta.sha256 } : {}),
        source: meta.source,
        ...(fingerprint ? { recipeFingerprint: fingerprint } : {}),
        startedAt: meta.startedAt,
        endedAt: Date.now(),
        ...(test ? { testSummary: test } : {}),
        ...(classroom.get(target.id)?.notes ? { notes: classroom.get(target.id)!.notes! } : {}),
      }),
    );
  } catch {
    /* history is best effort: a storage failure must not affect flashing */
  }
}

const delay = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });

/** Human text of an error, in the current language. */
export function errorText(e: unknown, fallback = 'error.unknown'): string {
  if (e instanceof Error && e.name === 'NoReplError') return t('fleet.board.no_repl');
  if (e instanceof FirmwareError) return t(`fleet.fw.${e.code}`, Object.fromEntries(Object.entries(e.params).map(([k, v]) => [k, String(v)])));
  if (e instanceof SessionError && e.code === 'closed') return t('fleet.board.disconnected');
  return problemText(problemFromError(e, fallback));
}

/** Text for the reason strings the runner and `runOne` produce (`chip_not_allowed:ESP32`, `test_failed:2`...). */
export function reasonText(reason: string | undefined): string {
  if (!reason) return '';
  const i = reason.indexOf(':');
  const code = i < 0 ? reason : reason.slice(0, i);
  const arg = i < 0 ? '' : reason.slice(i + 1);
  switch (code) {
    case 'chip_not_allowed':
      return t('fleet.reason.chip_not_allowed', { chip: arg });
    case 'chip_unknown':
      return t('fleet.reason.chip_unknown');
    case 'test_failed':
      return t('fleet.reason.test_failed', { n: arg });
    case 'board_gone':
      return t('fleet.board.disconnected');
    default:
      return reason;
  }
}

async function ensureCatalog(): Promise<readonly CatalogEntry[]> {
  if (fleet.catalog.length === 0) fleet.catalog = await loadCatalog();
  return fleet.catalog;
}

function firmwareFor(session: Session, recipe: Recipe, signal: AbortSignal, onProgress: (f: number) => void): Promise<Awaited<ReturnType<typeof resolveRecipeFirmware>>> {
  const chip = session.info!.chipName;
  const key = `${fleet.fingerprint ?? ''}|${chip}|${session.info!.flashBytes ?? ''}|${session.simulated ? 'sim' : 'real'}`;
  let cached = firmwareCache.get(key);
  if (!cached) {
    cached = ensureCatalog().then((catalog) =>
      resolveRecipeFirmware(recipe, {
        chip,
        flashBytes: session.info!.flashBytes,
        catalog,
        signal,
        onProgress,
        // Only simulated boards get made-up bytes; a real board always gets verified downloads.
        synthesize: session.simulated ? (c) => demoMergedImage(c) : undefined,
      }),
    );
    firmwareCache.set(key, cached);
    cached.catch(() => firmwareCache.delete(key));
  }
  return cached;
}

/** The per-board job: firmware -> flash -> files -> Wi-Fi -> test. Always resolves with an outcome. */
async function runOne(target: FlashTarget, signal: AbortSignal, report: ReportFn): Promise<TargetOutcome> {
  const recipe = fleet.recipe;
  const session = manager.sessions.find((s) => s.id === target.id);
  const startedAt = Date.now();
  if (!recipe || !fleet.confirmed) return { status: 'failed', error: t('fleet.recipe.not_confirmed') };
  if (!session?.info || session.status === 'closed' || session.status === 'lost') return { status: 'failed', error: 'board_gone' };
  const meta: JobMeta = { startedAt, name: recipe.name, sha256: undefined, source: 'recipe' };
  metaOf.set(target.id, meta);
  testSummaries.delete(target.id);

  const onAbort = (): void => session.cancel();
  signal.addEventListener('abort', onAbort, { once: true });
  let unsubscribe: (() => void) | undefined;
  try {
    report({ phase: 'write', fraction: 0, message: 'download' });
    const resolved = await firmwareFor(session, recipe, signal, (f) => report({ phase: 'write', fraction: f * 0.1, message: 'download' }));
    if (signal.aborted) return { status: 'cancelled' };
    meta.name = resolved.name;
    meta.sha256 = resolved.sha256;
    meta.source = resolved.source;

    const plan = validatePlan(resolved.parts, session.info.target);
    if (!plan.ok) {
      const first = [...plan.issues, ...plan.parts.flatMap((p) => p.issues)].find((i) => i.severity === 'error');
      return { status: 'failed', error: first ? t(`issue.${first.code}`, Object.fromEntries(Object.entries(first.params ?? {}).map(([k, v]) => [k, String(v)]))) : t('fleet.fw.plan_invalid') };
    }

    unsubscribe = session.subscribe((event) => {
      if (event.type === 'progress' && event.progress) {
        const p = event.progress;
        report({ phase: 'write', fraction: 0.1 + (p.step === 'write' ? p.fraction : 0) * 0.75, message: p.step });
      }
    });
    const result = await session.flash(resolved.parts, { eraseAll: recipe.erase === true, baud: fleet.baud });
    unsubscribe();
    unsubscribe = undefined;
    if (result.cancelled || signal.aborted) return { status: 'cancelled' };
    if (!result.ok) return { status: 'failed', error: errorText(result.error, 'flash.failed_msg') };

    const post = await afterFlash(session, recipe, signal, report, target.id);
    if (post) return post;
    return { status: 'ok', durationMs: Date.now() - startedAt };
  } catch (e) {
    if (signal.aborted || classifyError(e) === 'cancelled' || (e instanceof FirmwareError && e.code === 'aborted')) return { status: 'cancelled' };
    return { status: 'failed', error: errorText(e) };
  } finally {
    unsubscribe?.();
    signal.removeEventListener('abort', onAbort);
  }
}

/** MicroPython files, Wi-Fi and the board test. Returns an outcome only when something failed or was cancelled. */
async function afterFlash(session: Session, recipe: Recipe, signal: AbortSignal, report: ReportFn, id: string): Promise<TargetOutcome | undefined> {
  const wantsWifi = recipe.wifi === 'ask' && fleet.wifiSsid.trim() !== '' && wifiPassword !== '';
  const wantsFiles = (recipe.files?.length ?? 0) > 0;
  const wantsTest = recipe.test?.enabled === true;
  if (!wantsFiles && !wantsWifi && !wantsTest) return undefined;

  const files = wantsFiles ? await resolveRecipeFiles(recipe, { signal, demoBytes: session.simulated ? demoFileBytes : undefined }) : [];
  report({ phase: 'write', fraction: 0.88, message: 'reset' });
  await delay(session.simulated ? 600 : 2500, signal); // MicroPython needs a moment to boot after the reset
  if (signal.aborted) return { status: 'cancelled' };

  const ssid = fleet.wifiSsid.trim();
  const password = wifiPassword;
  return session.withRaw(
    async (port) => {
      const repl = await RawRepl.open(port);
      const device = new DeviceFiles(repl);
      if (files.length > 0) {
        report({ phase: 'write', fraction: 0.9, message: 'files' });
        await device.uploadTree(
          files.map((f) => ({ devicePath: f.devicePath, bytes: f.bytes })),
          { signal },
        );
      }
      if (wantsWifi) {
        report({ phase: 'wifi', fraction: 0.94, message: 'wifi' });
        await saveWifiConfig(device, ssid, password);
      }
      if (wantsTest) {
        report({ phase: 'test', fraction: 0.97, message: 'test' });
        const cfg = recipe.test;
        const result = await runBoardTest(
          repl,
          {
            ...(cfg?.i2c ? { sda: cfg.i2c.sda, scl: cfg.i2c.scl } : {}),
            ...(cfg?.led !== undefined ? { led: { pin: cfg.led } } : {}),
            wifi: true,
          },
          { declaredFlashBytes: session.info?.flashBytes },
        );
        const summary: TestSummary = { passed: result.counts.ok + result.counts.warn, failed: result.counts.fail, skipped: result.counts.skip };
        testSummaries.set(id, summary);
        if (result.counts.fail > 0) return { status: 'failed', error: `test_failed:${result.counts.fail}` } as TargetOutcome;
      }
      return undefined;
    },
    { owner: 'classroom', baud: 115200, signal },
  );
}

/* ------------------------------------------------------------------ classroom wiring */

function bindClassroom(next: ClassroomSession): void {
  detachClassroom?.();
  detachFleet?.();
  classroom = next;
  detachClassroom = classroom.subscribe(bump);
  detachFleet = attachFleetToClassroom(runner, classroom);
  runner.setAllowedChips(fleet.recipe?.chips);
  bump();
}

function syncBoards(): void {
  for (const s of manager.sessions) {
    const info = s.info;
    if (!info || s.status === 'closed') continue;
    const known = classroom.get(s.id);
    if (known) {
      classroom.setInfo(s.id, { chip: info.chipName, mac: info.mac });
      continue;
    }
    const mac = info.mac?.toLowerCase();
    const sameBoard = mac ? classroom.boards.some((b) => b.mac === mac) : false;
    if (!sameBoard) boardSeq++;
    // A board that reconnects keeps its name (matched by MAC inside `addBoard`).
    classroom.addBoard({ id: s.id, label: t('fleet.board.default_name', { n: boardSeq }), chip: info.chipName, mac: info.mac });
  }
  bump();
}

/** Call from the panel's setup. Idempotent: the subscriptions live as long as the page. */
export function initFleet(): void {
  if (!started) {
    started = true;
    boardSeq = 0;
    bindClassroom(classroom);
    detachMine = manager.subscribe((event) => {
      if (event.type === 'sessions' || (event.type === 'session' && (event.event.type === 'info' || event.event.type === 'status'))) syncBoards();
    });
    runner.subscribe(onFleetEvent);
    void ensureCatalog();
  }
  syncBoards();
}

/** Starts the one-second clock (elapsed times, stuck detection). Returns the stop function. */
export function startFleetClock(): () => void {
  if (!ticker) {
    fleet.now = Date.now();
    ticker = setInterval(() => {
      fleet.now = Date.now();
    }, 1000);
  }
  return () => {
    if (ticker) clearInterval(ticker);
    ticker = undefined;
  };
}

export function disposeFleet(): void {
  detachMine?.();
  detachMine = undefined;
}

/* ------------------------------------------------------------------ recipe loading */

async function propose(recipe: Recipe, origin: RecipeOrigin): Promise<void> {
  const fingerprint = await recipeFingerprint(recipe);
  fleet.failure = undefined;
  fleet.pending = { recipe, fingerprint, summary: buildTrustSummary(recipe), origin };
}

/** Text of a `.flashnode.json` (file, paste). The result is held for confirmation. */
export async function proposeRecipeText(text: string, origin: RecipeOrigin): Promise<boolean> {
  const parsed = parseRecipeText(text);
  if (!parsed.ok) {
    fleet.pending = undefined;
    fleet.failure = { kind: 'issues', issues: parsed.issues };
    return false;
  }
  await propose(parsed.recipe, origin);
  return true;
}

/** A recipe object that already passed validation (link decoding, editor). */
export async function proposeRecipe(recipe: Recipe, origin: RecipeOrigin): Promise<boolean> {
  const parsed = validateRecipe(recipe);
  if (!parsed.ok) {
    fleet.pending = undefined;
    fleet.failure = { kind: 'issues', issues: parsed.issues };
    return false;
  }
  await propose(parsed.recipe, origin);
  return true;
}

export function proposeFailure(failure: LoadFailure): void {
  fleet.pending = undefined;
  fleet.failure = failure;
}

/** `?recipe=<https url>`: downloads the JSON (never executes anything) and holds it for confirmation. */
export async function proposeRecipeUrl(address: string): Promise<boolean> {
  fleet.loading = true;
  fleet.incomingUrl = address;
  try {
    const text = await fetchPlainText(address, { max: 64 * 1024 });
    return await proposeRecipeText(text, 'url');
  } catch (e) {
    fleet.pending = undefined;
    fleet.failure = { kind: 'fetch', code: e instanceof FirmwareError ? e.code : 'network' };
    return false;
  } finally {
    fleet.loading = false;
  }
}

/** The person confirmed the trust summary: the recipe becomes the classroom's recipe. */
export function confirmPending(): void {
  const p = fleet.pending;
  if (!p) return;
  firmwareCache.clear();
  fleet.recipe = p.recipe;
  fleet.fingerprint = p.fingerprint;
  fleet.confirmed = true;
  fleet.pending = undefined;
  classroom.setRecipe(p.recipe, p.fingerprint);
  runner.setAllowedChips(p.recipe.chips);
  wifiPassword = '';
  fleet.wifiSsid = '';
  fleet.wifiReady = false;
  announcer.say(t('fleet.recipe.confirmed_live', { name: p.recipe.name }));
  bump();
}

export function discardPending(): void {
  fleet.pending = undefined;
}

export function dismissFailure(): void {
  fleet.failure = undefined;
}

export function clearRecipe(): void {
  if (fleet.running) return;
  fleet.recipe = undefined;
  fleet.fingerprint = undefined;
  fleet.confirmed = false;
  classroom.setRecipe(undefined, undefined);
  runner.setAllowedChips(undefined);
  firmwareCache.clear();
  bump();
}

export function setWifi(ssid: string, password: string): void {
  fleet.wifiSsid = ssid;
  wifiPassword = password;
  fleet.wifiReady = ssid.trim() !== '' && password !== '';
}

export function setConcurrency(n: number): void {
  runner.setConcurrency(n);
  fleet.concurrency = runner.concurrency;
}

/* ------------------------------------------------------------------ boards */

function liveSession(id: string): Session | undefined {
  const s = manager.sessions.find((x) => x.id === id);
  return s && s.info && s.status !== 'closed' && s.status !== 'lost' ? s : undefined;
}

export function boardViews(): BoardView[] {
  void fleet.rev;
  const now = fleet.now;
  return classroom.boards.map((board) => {
    const live = fleet.progress[board.id];
    const active = board.stage === 'flashing' || board.stage === 'wifi' || board.stage === 'testing';
    const elapsedMs = board.startedAt === undefined ? undefined : Math.max(0, (board.finishedAt ?? now) - board.startedAt);
    return {
      board,
      connected: liveSession(board.id) !== undefined,
      fraction: board.stage === 'done' ? 1 : (live?.fraction ?? 0),
      step: live?.step,
      elapsedMs,
      stuck: active && now - board.stageSince > STUCK_MS,
    };
  });
}

export function classroomStats(): ReturnType<ClassroomSession['stats']> {
  void fleet.rev;
  return classroom.stats();
}

export const classroomName = (): string => {
  void fleet.rev;
  return classroom.name;
};

export function renameClassroom(name: string): void {
  classroom.name = name.trim().slice(0, 80) || classroom.name;
  bump();
}

export function renameBoard(id: string, label: string): void {
  classroom.setLabel(id, label);
}

export function setBoardNotes(id: string, notes: string): void {
  classroom.setNotes(id, notes);
}

export async function removeBoard(id: string): Promise<void> {
  if (fleet.running && classroom.get(id) && ['flashing', 'wifi', 'testing'].includes(classroom.get(id)!.stage)) return;
  classroom.removeBoard(id);
  delete fleet.progress[id];
  // Disconnecting the port is part of removing it from the room, unless the Flash tab is using it.
  const s = manager.sessions.find((x) => x.id === id);
  if (s && !s.busy) await manager.remove(id);
  bump();
}

/** Needs a user gesture (Web Serial permission prompt): call it straight from a click handler. */
export async function addBoard(): Promise<void> {
  try {
    await manager.connect({ baud: fleet.baud, activate: false });
  } catch (e) {
    if (classifyError(e) !== 'cancelled') toasts.push(errorText(e), 'err');
  }
}

export interface DemoOptions {
  readonly chip: string;
  readonly count: number;
  /** Make the last board fail midway so retries can be tried. */
  readonly failLast: boolean;
}

/** Adds simulated boards (each with its own fake MicroPython) and, if needed, a demo recipe. */
export async function addDemoBoards(options: DemoOptions): Promise<void> {
  fleet.demo = true;
  initFleet();
  if (!fleet.recipe) {
    const ok = await proposeRecipe(demoRecipe(options.chip), 'demo');
    if (ok) confirmPending();
  }
  for (let i = 0; i < options.count; i++) {
    const fail = options.failLast && i === options.count - 1;
    const mpy = new MicroPythonSimulator({ machine: `${options.chip} module`, flashBytes: 8 * 1024 * 1024 });
    await manager.connectSimulated({ chip: options.chip, failure: fail ? 'midway' : 'none', simulateRawExchange: mpy.asResponder() }, { baud: fleet.baud, activate: false });
  }
  syncBoards();
}

/* ------------------------------------------------------------------ run control */

export function targetsFor(filter: (b: ClassroomBoard) => boolean): FlashTarget[] {
  return classroom.boards
    .filter((b) => filter(b) && liveSession(b.id))
    .map((b) => ({ id: b.id, label: b.label, chip: b.chip, mac: b.mac }));
}

/** True when the classroom can start: a confirmed recipe, at least one idle connected board, nothing running. */
export function canFlashAll(): boolean {
  void fleet.rev;
  return fleet.confirmed && !!fleet.recipe && !fleet.running && targetsFor((b) => b.stage !== 'done' && !isActive(b)).length > 0;
}

const isActive = (b: ClassroomBoard): boolean => b.stage === 'flashing' || b.stage === 'wifi' || b.stage === 'testing';

export function failedCount(): number {
  void fleet.rev;
  return classroom.boards.filter((b) => b.stage === 'failed' && liveSession(b.id)).length;
}

function begin(promise: Promise<FleetSummary>): void {
  fleet.running = true;
  fleet.summary = undefined;
  announcer.say(t('fleet.run.started_live'));
  void promise.catch((e) => {
    fleet.running = false;
    toasts.push(errorText(e), 'err');
  });
}

export function flashAll(): void {
  if (!canFlashAll()) return;
  const targets = targetsFor((b) => b.stage !== 'done' && !isActive(b));
  firmwareCache.clear();
  fleet.progress = {};
  for (const b of classroom.boards) if (b.stage === 'failed' && targets.some((x) => x.id === b.id)) classroom.reset(b.id);
  abort = new AbortController();
  begin(runner.run(targets, abort.signal));
}

export function retryFailed(): void {
  if (fleet.running || !fleet.confirmed) return;
  const failed = classroom.boards.filter((b) => b.stage === 'failed' && liveSession(b.id));
  if (failed.length === 0) return;
  abort = new AbortController();
  if (runner.statuses.some((s) => s.state === 'failed' && failed.some((b) => b.id === s.target.id))) {
    begin(runner.retryFailed(abort.signal));
  } else {
    for (const b of failed) classroom.reset(b.id);
    begin(runner.run(targetsFor((b) => failed.some((f) => f.id === b.id)), abort.signal));
  }
}

export function retryBoard(id: string): void {
  if (fleet.running || !fleet.confirmed) return;
  const b = classroom.get(id);
  if (!b || !liveSession(id)) return;
  classroom.reset(id);
  abort = new AbortController();
  begin(runner.run(targetsFor((x) => x.id === id), abort.signal));
}

export function stopAll(): void {
  runner.cancel();
}

export function stopBoard(id: string): void {
  runner.cancelTarget(id);
}

/* ------------------------------------------------------------------ export / import */

const mapRow = (row: ClassroomReportRow): ClassroomReportRow => ({ ...row, error: reasonText(row.error) });

export function exportCsv(): void {
  const csv = classroomRowsToCsv(classroom.rows().map(mapRow));
  downloadBlob(csvBlob(csv), `flashnode_aula_${stampForFile(new Date())}.csv`);
}

export function exportSession(): void {
  downloadText(classroom.toJson(), `flashnode_aula_${stampForFile(new Date())}.json`, 'application/json');
}

/** Replaces the classroom with a saved one. Its recipe goes through the confirmation again. */
export async function importSession(text: string): Promise<boolean> {
  const restored = ClassroomSession.restore(text);
  if (!restored.ok) {
    fleet.failure = { kind: 'session', reason: restored.reason };
    return false;
  }
  const session = restored.session;
  const recipe = session.recipe;
  session.setRecipe(undefined, undefined);
  fleet.recipe = undefined;
  fleet.fingerprint = undefined;
  fleet.confirmed = false;
  bindClassroom(session);
  fleet.failure = undefined;
  if (recipe) await proposeRecipe(recipe, 'session');
  syncBoards();
  return true;
}

export function resetClassroom(): void {
  if (fleet.running) return;
  boardSeq = 0;
  fleet.progress = {};
  fleet.summary = undefined;
  testSummaries.clear();
  const next = new ClassroomSession({ name: classroom.name });
  bindClassroom(next);
}

/** Label data for the printable labels (one per board that has a MAC). */
export function labelRows(): { mac?: string; chip?: string; firmware?: string; date?: string }[] {
  void fleet.rev;
  return classroom.boards
    .filter((b) => b.mac)
    .map((b) => ({
      ...(b.mac ? { mac: b.mac } : {}),
      ...(b.chip ? { chip: b.chip } : {}),
      ...(fleet.recipe ? { firmware: fleet.recipe.name } : {}),
      ...(b.finishedAt ? { date: new Date(b.finishedAt).toISOString().slice(0, 10) } : {}),
    }));
}

export function recipeAllows(chip: string | undefined): boolean {
  return fleet.recipe ? recipeAllowsChip(fleet.recipe, chip) : true;
}

