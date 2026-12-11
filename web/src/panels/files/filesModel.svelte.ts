/**
 * File browser model: current folder, listing, free space, uploads (with cancel), downloads, rename, delete,
 * mkdir and the text editor. Works on the open REPL of `MpyController`. All messages are i18n keys.
 */
import { downloadBlob } from '../../lib/download';
import type { DroppedFile } from '../../lib/drop';
import { baseName, describeMpyError, isAbort, joinDevicePath, normalizeDevicePath, parentDir, type DirEntry, type DiskUsage, type MpyProblem, type UploadEntry } from '../../lib/mpy';
import { toasts } from '../../design/toast.svelte';
import { t } from '../../state/i18n.svelte';
import type { MpyController } from '../../state/mpy.svelte';
import { dialogs } from './dialogs.svelte';

export const MAX_UPLOAD_FILE = 4 * 1024 * 1024;
export const MAX_EDIT_BYTES = 256 * 1024;

export interface TransferView {
  readonly kind: 'upload' | 'download';
  /** Current file path (device path for uploads). */
  readonly path: string;
  readonly index: number;
  readonly count: number;
  readonly bytesDone: number;
  readonly bytesTotal: number;
}

export interface EditorState {
  readonly path: string;
  /** Text when the file was opened (to know if it changed). */
  readonly original: string;
  text: string;
  saving: boolean;
}

export class FilesModel {
  cwd = $state('/');
  entries = $state<DirEntry[]>([]);
  usage = $state<DiskUsage | undefined>(undefined);
  listing = $state(false);
  loadedOnce = $state(false);
  problem = $state<MpyProblem | undefined>(undefined);
  transfer = $state<TransferView | undefined>(undefined);
  /** Busy with a short operation (rename, delete, mkdir, save). */
  working = $state(false);
  editor = $state<EditorState | undefined>(undefined);
  editorLoading = $state(false);
  /** Path of the entry the screen reader / keyboard focus should return to. */
  lastTouched = $state<string | undefined>(undefined);

  private abort: AbortController | undefined;

  constructor(readonly mpy: MpyController) {}

  get busy(): boolean {
    return this.listing || this.transfer !== undefined || this.working || this.editorLoading;
  }

  get crumbs(): { name: string; path: string }[] {
    const out = [{ name: '/', path: '/' }];
    let acc = '';
    for (const part of this.cwd.split('/').filter(Boolean)) {
      acc += '/' + part;
      out.push({ name: part, path: acc });
    }
    return out;
  }

  private fail(e: unknown): void {
    if (isAbort(e)) return;
    this.problem = describeMpyError(e);
  }

  private log(text: string): void {
    this.mpy.session.log.info(`[files] ${text}`);
  }

  async refresh(path: string = this.cwd): Promise<void> {
    this.listing = true;
    try {
      const [entries, usage] = await this.mpy.use(async ({ files }) => {
        const list = await files.listDir(path);
        const u = await files.diskUsage('/').catch(() => undefined);
        return [list, u] as const;
      });
      this.cwd = normalizeDevicePath(path);
      this.entries = entries;
      this.usage = usage;
      this.problem = undefined;
      this.loadedOnce = true;
    } catch (e) {
      if (path !== '/' && describeMpyError(e).key === 'mpy.err.file.not-found') {
        this.listing = false;
        await this.refresh('/');
        return;
      }
      this.fail(e);
    } finally {
      this.listing = false;
    }
  }

  go(path: string): Promise<void> {
    return this.refresh(path);
  }

  up(): Promise<void> {
    return this.refresh(parentDir(this.cwd));
  }

  cancelTransfer(): void {
    this.abort?.abort();
  }

  /* -------------------------------------------------------------- upload */

  /** Uploads dropped / picked files into the current folder (folders keep their structure). */
  async upload(dropped: readonly DroppedFile[]): Promise<void> {
    if (dropped.length === 0 || this.busy) return;
    const tooBig = dropped.filter((d) => d.file.size > MAX_UPLOAD_FILE);
    if (tooBig.length > 0) {
      this.problem = { key: 'mpy.files.too_big', params: { name: tooBig[0]!.file.name, max: Math.round(MAX_UPLOAD_FILE / 1048576) } };
      return;
    }
    let targets: { devicePath: string; file: File }[];
    try {
      targets = dropped.map((d) => ({ devicePath: normalizeDevicePath(`${this.cwd}/${d.path}`), file: d.file }));
    } catch (e) {
      this.fail(e);
      return;
    }
    const existing = new Set(this.entries.map((x) => x.path));
    const clashes = targets.filter((x) => existing.has(x.devicePath) || existing.has(topLevel(this.cwd, x.devicePath)));
    if (clashes.length > 0) {
      const ok = await dialogs.confirm({
        title: t('mpy.files.overwrite_title'),
        body: t('mpy.files.overwrite_body', { n: clashes.length }),
        items: clashes.map((c) => c.devicePath),
        confirmLabel: t('mpy.files.overwrite_confirm'),
        danger: true,
      });
      if (!ok) return;
    }
    const abort = new AbortController();
    this.abort = abort;
    this.problem = undefined;
    const total = targets.reduce((n, x) => n + x.file.size, 0);
    this.transfer = { kind: 'upload', path: targets[0]!.devicePath, index: 0, count: targets.length, bytesDone: 0, bytesTotal: total };
    try {
      const entries: UploadEntry[] = [];
      for (const x of targets) entries.push({ devicePath: x.devicePath, bytes: new Uint8Array(await x.file.arrayBuffer()) });
      const report = await this.mpy.use(({ files }) =>
        files.uploadTree(entries, {
          signal: abort.signal,
          onFile: (p) => {
            this.transfer = { kind: 'upload', path: p.path, index: p.index, count: p.count, bytesDone: p.bytesDone, bytesTotal: p.bytesTotal };
          },
        }),
      );
      this.log(`uploaded ${report.written.length} file(s), ${report.bytes} bytes`);
      toasts.push(t('mpy.files.uploaded', { n: report.written.length }), 'ok');
    } catch (e) {
      if (isAbort(e)) toasts.push(t('mpy.files.upload_cancelled'), 'info');
      this.fail(e);
    } finally {
      this.transfer = undefined;
      this.abort = undefined;
      await this.refresh();
    }
  }

  /* ------------------------------------------------------------ download */

  async download(entry: DirEntry): Promise<void> {
    if (entry.type !== 'file' || this.busy) return;
    const abort = new AbortController();
    this.abort = abort;
    this.problem = undefined;
    this.transfer = { kind: 'download', path: entry.path, index: 0, count: 1, bytesDone: 0, bytesTotal: entry.size };
    try {
      const bytes = await this.mpy.use(({ files }) =>
        files.readFile(entry.path, {
          signal: abort.signal,
          verify: true,
          onProgress: (p) => {
            this.transfer = { kind: 'download', path: entry.path, index: 0, count: 1, bytesDone: p.done, bytesTotal: p.total };
          },
        }),
      );
      downloadBlob(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), entry.name);
      this.log(`downloaded ${entry.path}`);
    } catch (e) {
      this.fail(e);
    } finally {
      this.transfer = undefined;
      this.abort = undefined;
    }
  }

  /* ------------------------------------------------------ rename/delete */

  async remove(entry: DirEntry): Promise<void> {
    if (this.busy) return;
    const ok = await dialogs.confirm({
      title: entry.type === 'dir' ? t('mpy.files.delete_dir_title') : t('mpy.files.delete_title'),
      body: entry.type === 'dir' ? t('mpy.files.delete_dir_body') : t('mpy.files.delete_body'),
      items: [entry.path],
      confirmLabel: t('mpy.files.delete_confirm'),
      danger: true,
    });
    if (!ok) return;
    this.working = true;
    try {
      await this.mpy.use(({ files }) => files.remove(entry.path));
      this.log(`deleted ${entry.path}`);
      if (this.editor?.path === entry.path) this.editor = undefined;
      toasts.push(t('mpy.files.deleted', { name: entry.name }), 'ok');
    } catch (e) {
      this.fail(e);
    } finally {
      this.working = false;
      await this.refresh();
    }
  }

  async rename(entry: DirEntry): Promise<void> {
    if (this.busy) return;
    const next = await dialogs.prompt({
      title: t('mpy.files.rename_title'),
      body: entry.path,
      label: t('mpy.files.rename_label'),
      initial: entry.name,
      confirmLabel: t('mpy.files.rename_confirm'),
      validate: (v) => validateName(v, entry.name),
    });
    if (next === undefined || next === entry.name) return;
    this.working = true;
    try {
      const to = joinDevicePath(parentDir(entry.path), next);
      await this.mpy.use(({ files }) => files.rename(entry.path, to));
      this.log(`renamed ${entry.path} -> ${to}`);
      this.lastTouched = to;
    } catch (e) {
      this.fail(e);
    } finally {
      this.working = false;
      await this.refresh();
    }
  }

  async mkdir(): Promise<void> {
    if (this.busy) return;
    const name = await dialogs.prompt({
      title: t('mpy.files.mkdir_title'),
      body: this.cwd,
      label: t('mpy.files.mkdir_label'),
      initial: '',
      confirmLabel: t('mpy.files.mkdir_confirm'),
      validate: (v) => validateName(v, ''),
    });
    if (!name) return;
    this.working = true;
    try {
      const path = joinDevicePath(this.cwd, name);
      await this.mpy.use(({ files }) => files.mkdirp(path));
      this.lastTouched = path;
    } catch (e) {
      this.fail(e);
    } finally {
      this.working = false;
      await this.refresh();
    }
  }

  /* -------------------------------------------------------------- editor */

  async edit(entry: DirEntry): Promise<void> {
    if (entry.type !== 'file' || this.busy) return;
    if (entry.size > MAX_EDIT_BYTES) {
      this.problem = { key: 'mpy.files.edit_too_big', params: { name: entry.name, kb: Math.round(MAX_EDIT_BYTES / 1024) } };
      return;
    }
    this.editorLoading = true;
    this.problem = undefined;
    try {
      const bytes = await this.mpy.use(({ files }) => files.readFile(entry.path, { verify: true }));
      if (bytes.includes(0)) {
        this.problem = { key: 'mpy.files.edit_binary', params: { name: entry.name } };
        return;
      }
      const text = new TextDecoder('utf-8').decode(bytes);
      this.editor = { path: entry.path, original: text, text, saving: false };
    } catch (e) {
      this.fail(e);
    } finally {
      this.editorLoading = false;
    }
  }

  /** New empty file in the current folder, opened in the editor. */
  async createFile(): Promise<void> {
    if (this.busy) return;
    const name = await dialogs.prompt({
      title: t('mpy.files.newfile_title'),
      body: this.cwd,
      label: t('mpy.files.newfile_label'),
      initial: '',
      confirmLabel: t('mpy.files.newfile_confirm'),
      validate: (v) => validateName(v, ''),
    });
    if (!name) return;
    const path = joinDevicePath(this.cwd, name);
    if (this.entries.some((x) => x.path === path)) {
      this.problem = { key: 'mpy.err.file.exists', params: { path } };
      return;
    }
    this.editor = { path, original: '', text: '', saving: false };
  }

  async saveEditor(): Promise<boolean> {
    const ed = this.editor;
    if (!ed || ed.saving) return false;
    ed.saving = true;
    this.problem = undefined;
    try {
      await this.mpy.use(({ files }) => files.writeFile(ed.path, ed.text, { verify: true }));
      this.editor = { path: ed.path, original: ed.text, text: ed.text, saving: false };
      this.log(`saved ${ed.path}`);
      toasts.push(t('mpy.files.saved', { name: baseName(ed.path) }), 'ok');
      void this.refresh();
      return true;
    } catch (e) {
      ed.saving = false;
      this.fail(e);
      return false;
    }
  }

  closeEditor(): void {
    this.editor = undefined;
  }
}

function topLevel(cwd: string, devicePath: string): string {
  const rel = devicePath.slice(cwd === '/' ? 1 : cwd.length + 1);
  const first = rel.split('/')[0] ?? '';
  return joinDevicePath(cwd, first);
}

/** A single path component: no slashes, no dots-only names, printable ASCII-ish, not too long. */
export function validateName(value: string, current: string): string | undefined {
  if (value === '') return t('mpy.files.name_empty');
  if (value === current) return undefined;
  if (/[\\/]/.test(value)) return t('mpy.files.name_slash');
  if (value === '.' || value === '..') return t('mpy.files.name_dots');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value) || value.length > 63) return t('mpy.files.name_invalid');
  return undefined;
}

const models = new WeakMap<MpyController, FilesModel>();

export function filesFor(mpy: MpyController): FilesModel {
  let m = models.get(mpy);
  if (!m) {
    m = new FilesModel(mpy);
    models.set(mpy, m);
  }
  return m;
}
