export interface DroppedFile {
  readonly file: File;
  /** Relative path inside a dropped/selected folder, or just the file name. */
  readonly path: string;
}

const MAX_FILES = 200;
const MAX_DEPTH = 6;

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function walk(entry: FileSystemEntry, out: DroppedFile[], depth: number): Promise<void> {
  if (out.length >= MAX_FILES || depth > MAX_DEPTH) return;
  if (entry.isFile) {
    const file = await fileOf(entry as FileSystemFileEntry);
    out.push({ file, path: entry.fullPath.replace(/^\/+/, '') || file.name });
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await readEntries(reader);
      if (batch.length === 0) break;
      for (const child of batch) await walk(child, out, depth + 1);
    }
  }
}

/** Collects dropped files, descending into dropped folders (e.g. an ESP-IDF `build/` directory). */
export async function collectDropped(dt: DataTransfer): Promise<DroppedFile[]> {
  // DataTransfer is only valid synchronously inside the event: grab everything first.
  const entries = Array.from(dt.items ?? [])
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry());
  const plain = Array.from(dt.files);
  const out: DroppedFile[] = [];
  if (entries.length > 0 && entries.every((e) => e !== null)) {
    for (const entry of entries) if (entry) await walk(entry, out, 0);
    return out;
  }
  return plain.map((file) => ({ file, path: file.name }));
}

export function fromFileList(list: FileList | null): DroppedFile[] {
  return Array.from(list ?? []).map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}

/* ------------------------------------------------- File System Access API (Chromium) */

interface FsHandle {
  readonly kind: 'file' | 'directory';
  readonly name: string;
}
interface FsFileHandle extends FsHandle {
  getFile(): Promise<File>;
}
interface FsDirectoryHandle extends FsHandle {
  values(): AsyncIterable<FsHandle>;
}

type DirectoryPicker = (options?: { mode?: 'read' }) => Promise<FsDirectoryHandle>;

const picker = (): DirectoryPicker | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker);

/** True where `showDirectoryPicker` exists (Chrome / Edge); elsewhere the folder `<input webkitdirectory>` is used. */
export const canPickDirectory = (): boolean => typeof picker() === 'function';

async function walkHandle(dir: FsDirectoryHandle, prefix: string, out: DroppedFile[], depth: number): Promise<void> {
  if (depth > MAX_DEPTH) return;
  for await (const handle of dir.values()) {
    if (out.length >= MAX_FILES) return;
    if (handle.kind === 'file') {
      const file = await (handle as FsFileHandle).getFile();
      out.push({ file, path: `${prefix}${handle.name}` });
    } else {
      await walkHandle(handle as FsDirectoryHandle, `${prefix}${handle.name}/`, out, depth + 1);
    }
  }
}

/** Lets the user choose a build folder. Throws an `AbortError` DOMException when cancelled. */
export async function pickDirectory(): Promise<DroppedFile[]> {
  const show = picker();
  if (!show) throw new Error('showDirectoryPicker is not available');
  const root = await show({ mode: 'read' });
  const out: DroppedFile[] = [];
  await walkHandle(root, `${root.name}/`, out, 0);
  return out;
}
