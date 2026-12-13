/**
 * The code editor's workspace (Project > Editor): the files, open tabs and the draft kept in this browser.
 * The rules live in the pure `lib/editor/workspace.ts`; this module holds the reactive state, saves the draft shortly
 * after each change and restores it on load. The code never leaves the browser.
 *
 * Code often holds Wi-Fi passwords, so where the draft lives is the user's choice: `localStorage` (default, survives
 * closing the browser) or `sessionStorage` ("only this tab", gone when the tab is closed: shared classroom computers).
 */
import {
  addFile,
  addTemplate,
  closeFile,
  deletePath,
  deserialize,
  emptyWorkspace,
  filesFromSnapshot,
  importFiles,
  openFile,
  renamePath,
  serialize,
  updateText,
  type Edit,
  type PathProblem,
  type TemplateKind,
  type WorkspaceData,
  type WsFile,
} from '../lib/editor/workspace';
import type { RepoSnapshot } from '../lib/contracts';

export const DRAFT_KEY = 'flashnode.editor.v1';
export const REMEMBER_KEY = 'flashnode.editor.remember';
const SAVE_DELAY_MS = 600;

const storageFor = (remember: boolean): Storage | undefined => (remember ? globalThis.localStorage : globalThis.sessionStorage);

function readRemember(): boolean {
  try {
    return globalThis.localStorage?.getItem(REMEMBER_KEY) !== '0';
  } catch {
    return true;
  }
}

function readDraft(remember: boolean): WorkspaceData | undefined {
  try {
    return deserialize(storageFor(remember)?.getItem(DRAFT_KEY));
  } catch {
    return undefined;
  }
}

const initialRemember = readRemember();

class EditorStore {
  /** Keep the draft after the browser is closed (localStorage) or only in this tab (sessionStorage). */
  remember = $state(initialRemember);
  ws = $state.raw<WorkspaceData>(readDraft(initialRemember) ?? emptyWorkspace());
  /** `saved`: the draft in storage matches; `pending`: a save is scheduled; `failed`: storage is full or blocked. */
  draft = $state<'saved' | 'pending' | 'failed'>('saved');
  /** Last problem of an explorer action (bad name, limits), as an i18n key. */
  problem = $state<string | undefined>(undefined);
  /** Bumped when the files are replaced from outside (template, import, "open in editor"), so the editor reloads. */
  revision = $state(0);
}

export const editor = new EditorStore();

let timer: ReturnType<typeof setTimeout> | undefined;

/** Writes the draft now. Returns false when storage refused it (quota, private mode). */
export function saveDraft(): boolean {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  try {
    storageFor(editor.remember)?.setItem(DRAFT_KEY, serialize(editor.ws));
    editor.draft = 'saved';
    return true;
  } catch {
    editor.draft = 'failed';
    return false;
  }
}

// Reloading (the update banner's "Reload" too) or closing the tab inside the save delay must not lose the last edits.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (timer !== undefined) saveDraft();
  });
}

/** Moves the draft between this browser (kept) and this tab only (deleted when the tab closes). */
export function setRemember(on: boolean): void {
  editor.remember = on;
  try {
    globalThis.localStorage?.setItem(REMEMBER_KEY, on ? '1' : '0');
    storageFor(!on)?.removeItem(DRAFT_KEY);
  } catch {
    /* storage blocked: saveDraft reports it */
  }
  saveDraft();
}

function set(ws: WorkspaceData, external = false): void {
  editor.ws = ws;
  editor.problem = undefined;
  if (external) editor.revision += 1;
  editor.draft = 'pending';
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(saveDraft, SAVE_DELAY_MS);
}

const problemKey = (p: PathProblem | 'too_large'): string => `editor.problem.${p}`;

function apply(r: Edit, external = false): boolean {
  if (r.ws) {
    set(r.ws, external);
    return true;
  }
  editor.problem = problemKey(r.problem);
  return false;
}

/** Text typed in the editor. Returns the file's path afterwards (it changes when a lone unnamed file gets its name). */
export function editText(path: string, text: string): string {
  const before = editor.ws;
  const after = updateText(before, path, text);
  if (after === before) return path;
  set(after);
  return after.files.length === 1 && before.files.length === 1 ? after.files[0]!.path : path;
}

export const newFile = (name: string, text = ''): boolean => apply(addFile(editor.ws, name, text));
export const rename = (from: string, to: string): boolean => apply(renamePath(editor.ws, from, to));
export const remove = (path: string): void => set(deletePath(editor.ws, path));
export const open = (path: string): void => set(openFile(editor.ws, path));
export const close = (path: string): void => set(closeFile(editor.ws, path));
export const useTemplate = (kind: TemplateKind, lang: 'es' | 'en'): boolean => apply(addTemplate(editor.ws, kind, lang), true);

/** Files read from the user's computer (button or drag & drop). Returns how many were added and refused. */
export function importLocal(files: readonly WsFile[]): { added: number; rejected: number } {
  const r = importFiles(editor.ws, files);
  if (r.added.length > 0) set(r.ws, true);
  editor.problem = r.rejected > 0 ? 'editor.problem.import_some' : undefined;
  return { added: r.added.length, rejected: r.rejected };
}

/** Empties the workspace (after the user confirmed). */
export function clearWorkspace(): void {
  set(emptyWorkspace(), true);
}

/** "Open in the editor": the text files of a loaded project replace the workspace. */
export async function openSnapshot(snapshot: RepoSnapshot): Promise<{ files: number; skipped: number }> {
  const { files, skipped } = await filesFromSnapshot(snapshot);
  if (files.length === 0) return { files: 0, skipped };
  const r = importFiles({ files: [], open: [], active: undefined, autoName: false }, files);
  const entry = r.ws.files.find((f) => f.path === 'main.py') ?? r.ws.files.find((f) => /\.ino$/i.test(f.path)) ?? r.ws.files[0]!;
  set({ ...r.ws, open: [entry.path], active: entry.path }, true);
  return { files: r.added.length, skipped: skipped + r.rejected };
}

/** Test hook: back to a fresh workspace without touching storage. */
export function resetEditorForTests(ws: WorkspaceData = emptyWorkspace()): void {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  editor.ws = ws;
  editor.draft = 'saved';
  editor.problem = undefined;
  editor.revision = 0;
}
