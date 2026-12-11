/**
 * Package installer (micropython-lib "mip" without Wi-Fi on the board): the BROWSER downloads and verifies the
 * package, then uploads the files over serial.
 *
 * Accepted specs (anything else is refused before any request): `name`, `name@version`, `github:org/repo/path[@ref]`
 * and `https://...` URLs. `gitlab:` / `codeberg:` are not offered. The index is fetched through the same-origin
 * proxy (`createProxiedFetch(fetch)` -> `/api/proxy?url=...`), which allowlists micropython.org.
 */
import {
  createProxiedFetch,
  describeMpyError,
  fetchIndex,
  isAbort,
  parsePackageSpec,
  PackageError,
  resolvePackages,
  searchIndex,
  type IndexEntry,
  type MpyProblem,
  type PackagePlan,
} from '../../lib/mpy';
import { toasts } from '../../design/toast.svelte';
import { t } from '../../state/i18n.svelte';
import type { MpyController } from '../../state/mpy.svelte';
import type { FilesModel } from './filesModel.svelte';

export const MAX_SPECS = 8;
const TARGET = '/lib';

/** Returns an i18n key when the spec is not allowed in the UI, otherwise undefined. */
export function specProblem(input: string): MpyProblem | undefined {
  const text = input.trim();
  if (text === '') return { key: 'mpy.pkg.spec_empty', params: {} };
  if (/^(gitlab|codeberg):/i.test(text)) return { key: 'mpy.pkg.spec_host', params: {} };
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^(github:|https:\/\/)/i.test(text)) {
    return { key: /^http:\/\//i.test(text) ? 'mpy.pkg.spec_http' : 'mpy.pkg.spec_host', params: {} };
  }
  try {
    parsePackageSpec(text);
  } catch (e) {
    return e instanceof PackageError ? describeMpyError(e) : { key: 'mpy.err.pkg.bad-spec', params: { subject: text } };
  }
  return undefined;
}

export class PackagesModel {
  query = $state('');
  index = $state<IndexEntry[] | undefined>(undefined);
  loadingIndex = $state(false);
  specs = $state<string[]>([]);
  specInput = $state('');
  plan = $state<PackagePlan | undefined>(undefined);
  resolving = $state(false);
  installing = $state(false);
  installProgress = $state<{ path: string; index: number; count: number; bytesDone: number; bytesTotal: number } | undefined>(undefined);
  problem = $state<MpyProblem | undefined>(undefined);
  installed = $state<string[]>([]);

  private abort: AbortController | undefined;
  private indexTried = false;
  private readonly fetcher = createProxiedFetch(fetch);

  constructor(
    readonly mpy: MpyController,
    readonly files: FilesModel,
  ) {}

  get results(): IndexEntry[] {
    return this.index ? searchIndex(this.index, this.query, 24) : [];
  }

  get busy(): boolean {
    return this.resolving || this.installing || this.loadingIndex;
  }

  /** Loads the index once per model; a failure is not retried on its own (call with `force`). */
  async loadIndex(force = false): Promise<void> {
    if (this.index || this.loadingIndex || (this.indexTried && !force)) return;
    this.indexTried = true;
    this.loadingIndex = true;
    this.problem = undefined;
    try {
      this.index = await fetchIndex({ fetch: this.fetcher });
    } catch (e) {
      this.problem = describeMpyError(e);
    } finally {
      this.loadingIndex = false;
    }
  }

  /** Adds a spec to the list (name from the search results or text typed by the user). */
  add(spec: string): boolean {
    const text = spec.trim();
    const p = specProblem(text);
    if (p) {
      this.problem = p;
      return false;
    }
    if (this.specs.length >= MAX_SPECS) {
      this.problem = { key: 'mpy.pkg.too_many', params: { max: MAX_SPECS } };
      return false;
    }
    if (!this.specs.includes(text)) this.specs = [...this.specs, text];
    this.problem = undefined;
    this.plan = undefined;
    return true;
  }

  remove(spec: string): void {
    this.specs = this.specs.filter((s) => s !== spec);
    this.plan = undefined;
  }

  addTyped(): void {
    if (this.add(this.specInput)) this.specInput = '';
  }

  cancel(): void {
    this.abort?.abort();
  }

  /** Downloads and verifies everything in the browser; nothing touches the board yet. */
  async prepare(): Promise<void> {
    if (this.specs.length === 0 || this.busy) return;
    const abort = new AbortController();
    this.abort = abort;
    this.resolving = true;
    this.plan = undefined;
    this.problem = undefined;
    try {
      const mpy = this.mpy.info?.mpyVersion;
      this.plan = await resolvePackages(this.specs, {
        fetch: this.fetcher,
        target: TARGET,
        signal: abort.signal,
        ...(mpy !== undefined ? { mpyVersion: mpy } : {}),
      });
    } catch (e) {
      if (!isAbort(e) && !(e instanceof PackageError && e.code === 'aborted')) this.problem = describeMpyError(e);
    } finally {
      this.resolving = false;
      this.abort = undefined;
    }
  }

  /** Uploads the prepared plan to /lib. */
  async install(): Promise<void> {
    const plan = this.plan;
    if (!plan || this.busy || this.files.busy) return;
    const abort = new AbortController();
    this.abort = abort;
    this.installing = true;
    this.problem = undefined;
    try {
      const report = await this.mpy.use(({ files }) =>
        files.uploadTree(plan.uploads, {
          signal: abort.signal,
          onFile: (p) => {
            this.installProgress = { path: p.path, index: p.index, count: p.count, bytesDone: p.bytesDone, bytesTotal: p.bytesTotal };
          },
        }),
      );
      this.installed = plan.packages.map((p) => `${p.name}@${p.version}`);
      this.mpy.session.log.info(`[packages] installed ${this.installed.join(', ')} (${report.written.length} files)`);
      toasts.push(t('mpy.pkg.installed', { n: plan.packages.length }), 'ok');
      this.specs = [];
      this.plan = undefined;
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    } finally {
      this.installing = false;
      this.installProgress = undefined;
      this.abort = undefined;
      await this.files.refresh();
    }
  }
}

const models = new WeakMap<MpyController, PackagesModel>();

export function packagesFor(mpy: MpyController, files: FilesModel): PackagesModel {
  let m = models.get(mpy);
  if (!m) {
    m = new PackagesModel(mpy, files);
    models.set(mpy, m);
  }
  return m;
}
