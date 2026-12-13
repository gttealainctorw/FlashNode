/**
 * Project panel state (owner: agent D1).
 *
 * Planner-owned contract, keep it:
 * - `requestRepo(spec)`: asks the Project panel to open a repository (`owner/repo[@ref][/path]` or a GitHub URL).
 *   Called by the incoming-link handler (`?repo=`, agent E) and by any "open in Project" action.
 * - `projectRequest.spec` / `projectRequest.seq`: the Project panel reacts to `seq` changes and consumes `spec`.
 *
 * Everything else here is the panel's own logic: loading a source (GitHub / ZIP / folder / the code editor / demo),
 * the deterministic plan (`lib/repo`), downloading and validating firmware parts, handing them to the Flash tab and
 * uploading MicroPython files. The panel components stay thin and read `proj`.
 */
import type { ConfigField, ProjectPlan, ReleaseAsset, RepoFile, RepoSnapshot } from '../lib/contracts';
import { targetFor } from '../lib/chips';
import { errorMessage } from '../lib/errors';
import { sha256Hex } from '../lib/hash';
import { validatePlan, type PlanPart, type PlanReport } from '../lib/image';
import { describeMpyError } from '../lib/mpy';
import { formatOffset } from '../lib/offsets';
import {
  GithubClient,
  RateLimitError,
  RepoError,
  cleanEntryPath,
  materializeUploads,
  planProject,
  snapshotFromFiles,
  snapshotFromZip,
  specToUrl,
  type ConfigTarget,
  type PlanResult,
  type RateInfo,
  type SkippedEntry,
} from '../lib/repo';
import { demoMicroPython, demoRelease, type DemoKind } from '../lib/repo/demo';
import { hasContent, snapshotFromWorkspace, type WorkspaceData } from '../lib/editor/workspace';
import { getGithubToken } from './ai.svelte';
import { fw, recomputePlan, setSource, type Problem } from './flash.svelte';
import { i18n } from './i18n.svelte';
import { mpyFor } from './mpy.svelte';
import { router } from './router.svelte';
import { board } from './sessions.svelte';
import type { Session } from '../lib/session';

/* -------------------------------------------------------------- planner contract */

export const projectRequest = $state<{ spec: string | undefined; seq: number }>({ spec: undefined, seq: 0 });

export function requestRepo(spec: string): void {
  projectRequest.spec = spec;
  projectRequest.seq += 1;
}

let handledSeq = 0;

/** The Project panel calls this from an effect on `projectRequest.seq`; returns each request once. */
export function takeRequest(): string | undefined {
  if (projectRequest.seq === handledSeq) return undefined;
  handledSeq = projectRequest.seq;
  return projectRequest.spec;
}

/* ------------------------------------------------------------------------ types */

export type SourceKind = 'github' | 'zip' | 'folder' | 'editor';
export type Phase = 'idle' | 'loading' | 'ready' | 'error';
export type PsramChoice = 'unknown' | 'none' | 'quad' | 'octal';

export interface PreparedPart {
  readonly name: string;
  readonly offset: number;
  readonly data: Uint8Array;
  readonly sha256: string;
  /** `verified`: matches the hash published by the source. `computed`: nothing was published, we computed it. */
  readonly hash: 'verified' | 'computed' | 'mismatch';
}

export interface Prepared {
  readonly signature: string;
  readonly chip: string;
  readonly parts: readonly PreparedPart[];
  readonly report: PlanReport;
}

export interface UploadOutcome {
  readonly ok: boolean;
  readonly cancelled: boolean;
  readonly files: number;
  readonly bytes: number;
  readonly error?: Problem;
  /** The board answered but does not run MicroPython/CircuitPython (offer to install it). */
  readonly noRuntime?: boolean;
}

/* ------------------------------------------------------------------------ store */

class ProjectStore {
  source = $state<SourceKind>('github');
  url = $state('');

  phase = $state<Phase>('idle');
  /** i18n key of what is happening while `phase === 'loading'`. */
  stage = $state('');
  error = $state.raw<Problem | undefined>(undefined);
  rate = $state.raw<RateInfo | undefined>(undefined);

  snapshot = $state.raw<RepoSnapshot | undefined>(undefined);
  skipped = $state.raw<readonly SkippedEntry[]>([]);
  label = $state('');
  demo = $state.raw<DemoKind | undefined>(undefined);
  /** Files edited by the AI assistant this session. */
  edited = $state.raw<readonly string[]>([]);

  chipChoice = $state('');
  env = $state('');
  releaseTag = $state('');

  result = $state.raw<PlanResult | undefined>(undefined);
  planning = $state(false);

  values = $state<Record<string, string>>({});
  extraFields = $state.raw<readonly ConfigField[]>([]);
  psram = $state<PsramChoice>('unknown');
  pinBoard = $state('');

  prepared = $state.raw<Prepared | undefined>(undefined);
  prep = $state({ busy: false, done: 0, total: 0, problem: undefined as Problem | undefined });

  upload = $state({
    busy: false,
    index: 0,
    count: 0,
    path: '',
    bytesDone: 0,
    bytesTotal: 0,
    outcome: undefined as UploadOutcome | undefined,
  });

  /** Chip used for the plan: the user's pick, else the connected board's. */
  get chip(): string | undefined {
    return this.chipChoice || board.info?.chipName || undefined;
  }

  get plan(): ProjectPlan | undefined {
    return this.result?.ok ? this.result.plan : undefined;
  }

  /** Detected fields plus the ones the AI suggested. */
  get fields(): readonly ConfigField[] {
    const base = this.plan?.config ?? [];
    const known = new Set(base.map((f) => f.key));
    return [...base, ...this.extraFields.filter((f) => !known.has(f.key))];
  }
}

export const proj = new ProjectStore();

/* ---------------------------------------------------------------------- helpers */

let abort: AbortController | undefined;
let loadSeq = 0;
let planSeq = 0;
let upAbort: AbortController | undefined;

export function problemOf(e: unknown): Problem {
  if (e instanceof RateLimitError) {
    return { key: e.authenticated ? 'project.err.rate_auth' : 'project.err.rate_anon', params: e.resetAt !== undefined ? { resetAt: e.resetAt } : {} };
  }
  if (e instanceof RepoError) return { key: `project.err.${e.code}`, params: { ...(e.params ?? {}) } };
  return { key: 'project.err.unknown', params: { error: errorMessage(e) } };
}

async function makeClient(signal?: AbortSignal): Promise<GithubClient> {
  const token = await getGithubToken().catch(() => undefined);
  return new GithubClient({ ...(token ? { token } : {}), ...(signal ? { signal } : {}) });
}

function encodeText(path: string, content: string): RepoFile {
  const bytes = new TextEncoder().encode(content);
  return { path, size: bytes.length, text: content, load: async () => bytes };
}

const MAX_ZIP = 80 * 1024 * 1024;

/* ---------------------------------------------------------------------- loading */

function begin(stage: string): { signal: AbortSignal; seq: number } {
  abort?.abort();
  abort = new AbortController();
  loadSeq += 1;
  proj.phase = 'loading';
  proj.stage = stage;
  proj.error = undefined;
  return { signal: abort.signal, seq: loadSeq };
}

function adopt(snapshot: RepoSnapshot, label: string, skipped: readonly SkippedEntry[], demo?: DemoKind): void {
  proj.snapshot = snapshot;
  proj.label = label;
  proj.skipped = skipped;
  proj.demo = demo;
  proj.edited = [];
  proj.env = '';
  proj.releaseTag = '';
  proj.values = {};
  proj.extraFields = [];
  proj.prepared = undefined;
  proj.prep.problem = undefined;
  proj.upload.outcome = undefined;
  proj.phase = 'ready';
  void replan();
}

function fail(e: unknown, seq: number): void {
  if (seq !== loadSeq) return;
  if (e instanceof RepoError && e.code === 'aborted') {
    proj.phase = proj.snapshot ? 'ready' : 'idle';
    return;
  }
  if (e instanceof RateLimitError) proj.rate = { remaining: 0, resetAt: e.resetAt };
  proj.error = problemOf(e);
  proj.phase = 'error';
}

export function cancelLoad(): void {
  abort?.abort();
}

export async function loadGithub(input: string): Promise<void> {
  const text = input.trim();
  if (!text) return;
  const { signal, seq } = begin('project.stage.github');
  try {
    const client = await makeClient(signal);
    const r = await client.snapshotFromUrl(specToUrl(text));
    if (seq !== loadSeq) return;
    proj.rate = r.rate;
    const ref = r.ref;
    adopt(r.snapshot, `${ref.owner}/${ref.repo}${ref.ref ? '@' + ref.ref : ''}${ref.path ? '/' + ref.path : ''}`, r.skipped);
  } catch (e) {
    fail(e, seq);
  }
}

export async function loadZip(file: File): Promise<void> {
  const { seq } = begin('project.stage.zip');
  try {
    if (file.size > MAX_ZIP) throw new RepoError('too_large', 'zip too large', { max: MAX_ZIP });
    const bytes = new Uint8Array(await file.arrayBuffer());
    const r = await snapshotFromZip(bytes, { type: 'zip', name: file.name });
    if (seq !== loadSeq) return;
    adopt(r.snapshot, file.name, r.skipped);
  } catch (e) {
    fail(e, seq);
  }
}

export async function loadFolder(files: FileList | readonly File[]): Promise<void> {
  const { seq } = begin('project.stage.folder');
  try {
    const list = Array.from(files);
    const r = await snapshotFromFiles(list);
    if (seq !== loadSeq) return;
    adopt(r.snapshot, r.folderName ?? 'carpeta', r.skipped);
  } catch (e) {
    fail(e, seq);
  }
}

/** Project > Editor: the editor's files go through the same snapshot rules as a folder or a ZIP. */
export async function loadWorkspace(ws: WorkspaceData): Promise<void> {
  if (!hasContent(ws)) return;
  const { seq } = begin('project.stage.editor');
  try {
    const r = await snapshotFromWorkspace(ws);
    if (seq !== loadSeq) return;
    adopt(r.snapshot, 'Editor', r.skipped);
  } catch (e) {
    fail(e, seq);
  }
}

let demoFetch: ((a: ReleaseAsset) => Promise<Uint8Array>) | undefined;

/** Bundled fixtures (no network). The release demo is built for the connected chip (default ESP32-S3). */
export async function loadDemo(kind: DemoKind): Promise<void> {
  const { seq } = begin('project.stage.demo');
  try {
    if (kind === 'mpy') {
      demoFetch = undefined;
      adopt(demoMicroPython(), 'demo-estacion-micropython', [], kind);
    } else {
      const d = await demoRelease(proj.chip ?? 'ESP32-S3');
      demoFetch = d.fetchAsset;
      adopt(d.snapshot, 'demo-firmware-con-release', [], kind);
    }
  } catch (e) {
    fail(e, seq);
  }
}

export function resetProject(): void {
  abort?.abort();
  loadSeq += 1;
  planSeq += 1;
  Object.assign(proj, {
    phase: 'idle',
    error: undefined,
    snapshot: undefined,
    skipped: [],
    label: '',
    demo: undefined,
    edited: [],
    env: '',
    releaseTag: '',
    result: undefined,
    values: {},
    extraFields: [],
    prepared: undefined,
  });
  proj.prep.problem = undefined;
  proj.upload.outcome = undefined;
}

/* ------------------------------------------------------------------------- plan */

/** Runs the deterministic planner for the current snapshot and chip. Downloads nothing unless `download` is set. */
export async function replan(options: { download?: boolean } = {}): Promise<void> {
  const snapshot = proj.snapshot;
  if (!snapshot) return;
  const seq = ++planSeq;
  proj.planning = true;
  const chip = proj.chip;
  const flashBytes = board.info?.flashBytes;
  const download = options.download === true;
  const asset = proj.demo === 'release' ? demoFetch : download ? async (a: ReleaseAsset) => (await makeClient()).fetchViaProxy(a.downloadUrl) : undefined;
  try {
    const result = await planProject(snapshot, {
      ...(chip ? { chip } : {}),
      ...(flashBytes ? { flashBytes } : {}),
      ...(proj.env ? { env: proj.env } : {}),
      ...(proj.releaseTag ? { releaseTag: proj.releaseTag } : {}),
      lang: i18n.lang,
      fetchUrl: async (url) => (await makeClient()).fetchViaProxy(url),
      ...(asset ? { fetchAsset: asset } : {}),
      // Parts stay downloadable on demand ("Descargar y comprobar") without downloading anything while planning.
      loadAsset: async (a: ReleaseAsset) => (await makeClient()).fetchViaProxy(a.downloadUrl),
    });
    if (seq !== planSeq) return;
    proj.result = result;
    if (result.ok) {
      for (const f of result.plan.config) if (proj.values[f.key] === undefined) proj.values[f.key] = f.default ?? '';
      const sig = signatureOf(result.plan);
      if (proj.prepared && proj.prepared.signature !== sig) proj.prepared = undefined;
    } else {
      proj.prepared = undefined;
    }
  } catch (e) {
    if (seq !== planSeq) return;
    proj.result = undefined;
    proj.error = problemOf(e);
    proj.phase = 'error';
  } finally {
    if (seq === planSeq) proj.planning = false;
  }
}

function signatureOf(plan: ProjectPlan): string {
  return plan.flashParts.map((p) => `${p.name}@${p.offset}:${p.sha256 ?? ''}`).join('|');
}

/* ------------------------------------------------------------------ flash parts */

/** Downloads every part, checks its hash and runs `lib/image.validatePlan` for the target chip. */
export async function prepareFlash(): Promise<void> {
  const plan = proj.plan;
  const chip = proj.chip;
  if (!plan || !chip || proj.prep.busy || plan.flashParts.length === 0) return;
  proj.prep.busy = true;
  proj.prep.problem = undefined;
  proj.prep.done = 0;
  proj.prep.total = plan.flashParts.length;
  try {
    const parts: PreparedPart[] = [];
    for (const part of plan.flashParts) {
      const data = await part.load();
      const sha256 = await sha256Hex(data);
      const hash = part.sha256 ? (part.sha256.toLowerCase() === sha256 ? 'verified' : 'mismatch') : 'computed';
      parts.push({ name: part.name, offset: part.offset, data, sha256, hash });
      proj.prep.done += 1;
    }
    const target = targetFor(chip, board.info?.flashBytes);
    const planParts: PlanPart[] = parts.map((p) => ({ name: p.name, offset: p.offset, data: p.data }));
    const report = validatePlan(planParts, target);
    proj.prepared = { signature: signatureOf(plan), chip, parts, report };
  } catch (e) {
    proj.prep.problem = problemOf(e);
    proj.prepared = undefined;
  } finally {
    proj.prep.busy = false;
  }
}

export function preparedIsGood(p: Prepared | undefined): boolean {
  return !!p && p.report.ok && p.parts.every((x) => x.hash !== 'mismatch');
}

/** Puts the prepared parts into the Flash tab as custom files and opens it. Always re-validated there. */
export async function sendToFlash(): Promise<void> {
  const p = proj.prepared;
  if (!preparedIsGood(p)) return;
  setSource('custom');
  fw.rows = p!.parts.map((part, i) => ({
    id: 9_000_000 + i,
    name: part.name,
    size: part.data.length,
    offsetText: formatOffset(part.offset),
    data: part.data,
    sha256: part.sha256,
    loading: false,
  }));
  fw.notices = [{ key: 'project.flash.handoff', params: { count: p!.parts.length, label: proj.label } }];
  await recomputePlan();
  router.go('flash');
}

/* ----------------------------------------------------------------- MicroPython */

function configTargets(): ConfigTarget[] {
  return [...proj.fields] as ConfigTarget[];
}

/** Keys of fields the user still has to fill (secrets and fields without a default). */
export function missingFields(): string[] {
  return proj.fields.filter((f) => (f.secret || f.default === undefined) && !(proj.values[f.key] ?? '').trim()).map((f) => f.key);
}

export function cancelUpload(): void {
  upAbort?.abort();
}

/** Substitutes the user's values locally and writes the project to the board's filesystem. */
export async function uploadProject(session: Session | undefined = board.active): Promise<void> {
  const plan = proj.plan;
  if (!plan || !session || proj.upload.busy || plan.uploads.length === 0) return;
  const up = proj.upload;
  up.busy = true;
  up.outcome = undefined;
  up.index = 0;
  up.count = plan.uploads.length;
  up.bytesDone = 0;
  up.bytesTotal = 0;
  up.path = '';
  upAbort = new AbortController();
  const signal = upAbort.signal;
  try {
    const m = await materializeUploads(plan.uploads, configTargets(), proj.values);
    if (m.unresolved.length > 0) {
      up.outcome = { ok: false, cancelled: false, files: 0, bytes: 0, error: { key: 'project.up.unresolved', params: { keys: m.unresolved.join(', ') } } };
      return;
    }
    const ctrl = mpyFor(session);
    const report = await ctrl.use(({ files }) =>
      files.uploadTree(m.files, {
        signal,
        onFile: (p) => {
          up.index = p.index + 1;
          up.count = p.count;
          up.path = p.path;
          up.bytesDone = p.bytesDone;
          up.bytesTotal = p.bytesTotal;
        },
      }),
    );
    up.outcome = { ok: true, cancelled: false, files: report.written.length + report.skipped.length, bytes: report.bytes };
  } catch (e) {
    if (signal.aborted) {
      up.outcome = { ok: false, cancelled: true, files: 0, bytes: 0 };
    } else {
      const p = describeMpyError(e);
      up.outcome = {
        ok: false,
        cancelled: false,
        files: 0,
        bytes: 0,
        error: { key: p.key, params: p.params ?? {} },
        ...(p.noRepl ? { noRuntime: true } : {}),
      };
    }
  } finally {
    up.busy = false;
    upAbort = undefined;
  }
}

/* ------------------------------------------------------------------ AI callbacks */

const MAX_EDIT_FILES = 40;
const MAX_EDIT_BYTES = 512 * 1024;

/** The user accepted AI-proposed changes: they replace/add files in the in-memory snapshot and the plan is redone. */
export function applyEdits(edits: readonly { path: string; content: string }[]): void {
  const snapshot = proj.snapshot;
  if (!snapshot) return;
  const files = new Map(snapshot.files.map((f) => [f.path, f] as const));
  const changed: string[] = [];
  for (const e of edits.slice(0, MAX_EDIT_FILES)) {
    const path = cleanEntryPath(e.path);
    if (path === null || e.content.length > MAX_EDIT_BYTES) continue;
    files.set(path, encodeText(path, e.content));
    changed.push(path);
  }
  if (changed.length === 0) return;
  proj.snapshot = { ...snapshot, files: [...files.values()] };
  proj.edited = [...new Set([...proj.edited, ...changed])];
  proj.prepared = undefined;
  void replan();
}

/** The user accepted AI-suggested configuration fields. */
export function mergeConfigFields(fields: readonly ConfigField[]): void {
  const have = new Set(proj.fields.map((f) => f.key));
  const fresh = fields.filter((f) => f.key && !have.has(f.key)).slice(0, 20);
  if (fresh.length === 0) return;
  proj.extraFields = [...proj.extraFields, ...fresh];
  for (const f of fresh) if (proj.values[f.key] === undefined) proj.values[f.key] = f.default ?? '';
}
