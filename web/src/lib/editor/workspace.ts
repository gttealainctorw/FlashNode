/**
 * Pure model of the code editor's workspace (Project > Editor): a small multi-file project kept in the browser.
 * Paths, limits, the automatic first-file name, the explorer tree, open tabs, draft (de)serialisation and the
 * conversion to and from a `RepoSnapshot`. No DOM and no CodeMirror here, so all of it runs in Node tests.
 */
import type { RepoSnapshot } from '../contracts';
import { normalizeRelPath } from '../flasherArgs';
import { basename, buildSnapshot, decodeText, guessLanguage, isIgnoredPath, isTextCandidate, LIMITS, type BuildResult, type RawEntry } from '../repo/snapshot';

export interface WsFile {
  readonly path: string;
  readonly text: string;
}

export interface WorkspaceData {
  readonly files: readonly WsFile[];
  /** Paths shown as tabs, in tab order. */
  readonly open: readonly string[];
  readonly active: string | undefined;
  /**
   * True while the workspace is a single file the user has not named: its name then follows its content
   * (`main.py` for MicroPython, `sketch/sketch.ino` for an Arduino sketch), so pasting code just works.
   */
  readonly autoName: boolean;
}

export const WS_LIMITS = {
  maxFiles: 200,
  maxTotalBytes: 512 * 1024,
  maxFileBytes: LIMITS.maxTextBytes,
} as const;

export const DEFAULT_PY = 'main.py';
export const DEFAULT_INO = 'sketch/sketch.ino';

const enc = new TextEncoder();
export const byteLength = (text: string): number => enc.encode(text).length;
export const totalBytes = (files: readonly WsFile[]): number => files.reduce((n, f) => n + byteLength(f.text), 0);

/** CodeMirror works with `\n`; files dropped from Windows come with `\r\n`. */
export const normalizeEol = (text: string): string => text.replace(/\r\n?/g, '\n');

export function emptyWorkspace(): WorkspaceData {
  return { files: [{ path: DEFAULT_PY, text: '' }], open: [DEFAULT_PY], active: DEFAULT_PY, autoName: true };
}

/** The untouched starting state: one empty, automatically named file. */
export function isPristine(ws: WorkspaceData): boolean {
  return ws.autoName && ws.files.length === 1 && ws.files[0]!.text.trim() === '';
}

export function hasContent(ws: WorkspaceData): boolean {
  return ws.files.some((f) => f.text.trim() !== '');
}

/* ------------------------------------------------------------------------------------------ paths */

export type PathProblem = 'empty' | 'unsafe' | 'ignored' | 'exists' | 'folder_clash' | 'too_many';
export type PathCheck = { readonly ok: true; readonly path: string } | { readonly ok: false; readonly problem: PathProblem };

/** Validates a name typed by the user ("lib/sensor.py"). `except` is the path being renamed (it may keep its name). */
export function checkPath(raw: string, existing: readonly string[], except?: string): PathCheck {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, problem: 'empty' };
  const path = normalizeRelPath(trimmed);
  if (path === null || path.endsWith('/') || /[<>:"|?*]/.test(path)) return { ok: false, problem: 'unsafe' };
  if (isIgnoredPath(path)) return { ok: false, problem: 'ignored' };
  const others = existing.filter((p) => p !== except);
  const lower = path.toLowerCase();
  // Same name with different case would collide on the board's FAT filesystem and on Windows.
  if (others.some((p) => p.toLowerCase() === lower)) return { ok: false, problem: 'exists' };
  // "lib" cannot be both a file and a folder.
  if (others.some((p) => p.toLowerCase().startsWith(lower + '/') || lower.startsWith(p.toLowerCase() + '/'))) return { ok: false, problem: 'folder_clash' };
  if (except === undefined && others.length >= WS_LIMITS.maxFiles) return { ok: false, problem: 'too_many' };
  return { ok: true, path };
}

/** `main.py` -> `main_2.py`; an Arduino `sketch/sketch.ino` -> `sketch_2/sketch_2.ino` (the folder must match). */
export function uniquePath(path: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((p) => p.toLowerCase()));
  const clash = (p: string): boolean => taken.has(p.toLowerCase()) || existing.some((e) => e.toLowerCase().startsWith(p.toLowerCase() + '/'));
  if (!clash(path)) return path;
  const slash = path.lastIndexOf('/');
  const dir = slash < 0 ? '' : path.slice(0, slash);
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  const parent = dir.slice(dir.lastIndexOf('/') + 1);
  const sketch = /\.ino$/i.test(ext) && parent === stem;
  for (let n = 2; n < 1000; n++) {
    const s = `${stem}_${n}`;
    const candidate = sketch ? `${dir.slice(0, dir.length - parent.length)}${s}/${s}${ext}` : `${dir ? dir + '/' : ''}${s}${ext}`;
    if (!clash(candidate)) return candidate;
  }
  return path;
}

/* ------------------------------------------------------------------------------------ the project */

/** The file a board runs first: `main.py` / `code.py` at the root, else the first sketch, else the first Python file. */
export function entryPath(files: readonly WsFile[]): string | undefined {
  const paths = files.map((f) => f.path);
  return (
    paths.find((p) => p === 'main.py') ??
    paths.find((p) => p === 'code.py') ??
    paths.filter((p) => /\.ino$/i.test(p)).sort((a, b) => a.split('/').length - b.split('/').length)[0] ??
    paths.find((p) => /\.py$/i.test(p) && !p.includes('/') && p !== 'boot.py') ??
    paths.find((p) => /\.py$/i.test(p))
  );
}

export function workspaceLanguage(files: readonly WsFile[]): 'python' | 'arduino' | 'unknown' {
  const entry = entryPath(files);
  if (!entry) return 'unknown';
  if (/\.ino$/i.test(entry)) return 'arduino';
  if (/\.py$/i.test(entry)) return 'python';
  return 'unknown';
}

/** The name an automatically named single file should have for this content, if it can be told. */
export function autoNameFor(text: string): string | undefined {
  const lang = guessLanguage(text);
  if (lang === 'arduino') return DEFAULT_INO;
  if (lang === 'python') return DEFAULT_PY;
  return undefined;
}

/* --------------------------------------------------------------------------------------- editing */

export type Edit = { readonly ws: WorkspaceData; readonly problem?: undefined } | { readonly ws?: undefined; readonly problem: PathProblem | 'too_large' };

function replacePath(list: readonly string[], from: string, to: string): string[] {
  return list.map((p) => (p === from ? to : p));
}

/** New text for a file. Applies the automatic name of a lone, unnamed file. */
export function updateText(ws: WorkspaceData, path: string, text: string): WorkspaceData {
  if (!ws.files.some((f) => f.path === path)) return ws;
  let files = ws.files.map((f) => (f.path === path ? { path, text } : f));
  let { open, active } = ws;
  if (ws.autoName && files.length === 1) {
    const wanted = autoNameFor(text);
    if (wanted && wanted !== path) {
      files = [{ path: wanted, text }];
      open = replacePath(open, path, wanted);
      active = active === path ? wanted : active;
    }
  }
  return { ...ws, files, open, active };
}

export function addFile(ws: WorkspaceData, raw: string, text = ''): Edit {
  const check = checkPath(raw, ws.files.map((f) => f.path));
  if (!check.ok) return { problem: check.problem };
  const body = normalizeEol(text);
  if (byteLength(body) > WS_LIMITS.maxFileBytes || totalBytes(ws.files) + byteLength(body) > WS_LIMITS.maxTotalBytes) return { problem: 'too_large' };
  const { path } = check;
  return { ws: { files: [...ws.files, { path, text: body }], open: [...ws.open.filter((p) => p !== path), path], active: path, autoName: false } };
}

/** Renames a file, or a folder (every file under `from/`). The user picked the name, so automatic naming stops. */
export function renamePath(ws: WorkspaceData, from: string, raw: string): Edit {
  const isFile = ws.files.some((f) => f.path === from);
  const prefix = from + '/';
  const moving = isFile ? [from] : ws.files.map((f) => f.path).filter((p) => p.startsWith(prefix));
  if (moving.length === 0) return { problem: 'empty' };
  const target = normalizeRelPath(raw.trim());
  if (target === null) return { problem: raw.trim() ? 'unsafe' : 'empty' };
  if (target === from) return { ws: { ...ws, autoName: false } };
  const map = new Map(moving.map((p) => [p, isFile ? target : target + p.slice(from.length)] as const));
  const rest = ws.files.map((f) => f.path).filter((p) => !map.has(p));
  for (const next of map.values()) {
    const check = checkPath(next, rest, '');
    if (!check.ok) return { problem: check.problem };
    if (check.path !== next) return { problem: 'unsafe' };
  }
  const to = (p: string): string => map.get(p) ?? p;
  return {
    ws: {
      files: ws.files.map((f) => (map.has(f.path) ? { path: to(f.path), text: f.text } : f)),
      open: ws.open.map(to),
      active: ws.active === undefined ? undefined : to(ws.active),
      autoName: false,
    },
  };
}

/** Removes a file, or a whole folder. */
export function deletePath(ws: WorkspaceData, path: string): WorkspaceData {
  const gone = (p: string): boolean => p === path || p.startsWith(path + '/');
  const files = ws.files.filter((f) => !gone(f.path));
  if (files.length === ws.files.length) return ws;
  let next: WorkspaceData = { ...ws, files, open: ws.open.filter((p) => !gone(p)), autoName: false };
  if (ws.active !== undefined && gone(ws.active)) next = { ...next, active: neighbour(ws.open, ws.active, next.open) ?? files[0]?.path };
  if (next.active !== undefined && !next.open.includes(next.active)) next = { ...next, open: [...next.open, next.active] };
  return next;
}

/** Paths inside a folder (for the delete confirmation). */
export const pathsUnder = (ws: WorkspaceData, path: string): string[] => ws.files.map((f) => f.path).filter((p) => p === path || p.startsWith(path + '/'));

function neighbour(before: readonly string[], closed: string, after: readonly string[]): string | undefined {
  const i = before.indexOf(closed);
  for (let d = 1; d < before.length; d++) {
    const right = before[i + d];
    if (right !== undefined && after.includes(right)) return right;
    const left = before[i - d];
    if (left !== undefined && after.includes(left)) return left;
  }
  return after[0];
}

export function openFile(ws: WorkspaceData, path: string): WorkspaceData {
  if (!ws.files.some((f) => f.path === path)) return ws;
  return { ...ws, open: ws.open.includes(path) ? ws.open : [...ws.open, path], active: path };
}

/** Closes a tab; the file stays in the explorer. Focus moves to the tab on the right, like VS Code. */
export function closeFile(ws: WorkspaceData, path: string): WorkspaceData {
  if (!ws.open.includes(path)) return ws;
  const open = ws.open.filter((p) => p !== path);
  const active = ws.active === path ? neighbour(ws.open, path, open) : ws.active;
  return { ...ws, open, active: open.length === 0 ? undefined : active };
}

/** Adds files read from the user's computer. Conflicting names get a suffix; the untouched starting file is replaced. */
export function importFiles(ws: WorkspaceData, incoming: readonly WsFile[]): { ws: WorkspaceData; added: string[]; rejected: number } {
  let base = isPristine(ws) ? { files: [], open: [], active: undefined, autoName: false } : ws;
  const added: string[] = [];
  let rejected = 0;
  for (const f of incoming) {
    const clean = normalizeRelPath(f.path);
    if (clean === null) {
      rejected++;
      continue;
    }
    const r = addFile(base, uniquePath(clean, base.files.map((x) => x.path)), f.text);
    if (!r.ws) {
      rejected++;
      continue;
    }
    base = r.ws;
    added.push(base.active!);
  }
  if (added.length === 0) return { ws, added, rejected };
  return { ws: { ...base, active: added[0], autoName: false }, added, rejected };
}

/* --------------------------------------------------------------------------------------- explorer */

export type TreeNode =
  | { readonly kind: 'dir'; readonly name: string; readonly path: string; readonly children: readonly TreeNode[] }
  | { readonly kind: 'file'; readonly name: string; readonly path: string };

/** Folders first, then files, each sorted by name (case-insensitive), like VS Code's explorer. */
export function buildTree(paths: readonly string[]): TreeNode[] {
  interface Dir {
    dirs: Map<string, Dir>;
    files: string[];
  }
  const root: Dir = { dirs: new Map(), files: [] };
  for (const p of paths) {
    const parts = p.split('/');
    let d = root;
    for (const seg of parts.slice(0, -1)) {
      let next = d.dirs.get(seg);
      if (!next) {
        next = { dirs: new Map(), files: [] };
        d.dirs.set(seg, next);
      }
      d = next;
    }
    d.files.push(p);
  }
  const cmp = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  const walk = (d: Dir, prefix: string): TreeNode[] => [
    ...[...d.dirs.entries()].sort(([a], [b]) => cmp(a, b)).map(([name, sub]): TreeNode => ({ kind: 'dir', name, path: prefix + name, children: walk(sub, prefix + name + '/') })),
    ...d.files.sort((a, b) => cmp(basename(a), basename(b))).map((p): TreeNode => ({ kind: 'file', name: basename(p), path: p })),
  ];
  return walk(root, '');
}

/* ------------------------------------------------------------------------------------ persistence */

const DRAFT_VERSION = 1;

export function serialize(ws: WorkspaceData): string {
  return JSON.stringify({ v: DRAFT_VERSION, files: ws.files, open: ws.open, active: ws.active ?? null, autoName: ws.autoName });
}

/** Restores a saved draft. Anything malformed, unsafe or over the limits is dropped rather than trusted. */
export function deserialize(text: string | null | undefined): WorkspaceData | undefined {
  if (!text) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null) return undefined;
  const o = raw as Record<string, unknown>;
  if (o['v'] !== DRAFT_VERSION || !Array.isArray(o['files'])) return undefined;
  let ws: WorkspaceData = { files: [], open: [], active: undefined, autoName: false };
  for (const f of o['files'] as unknown[]) {
    if (typeof f !== 'object' || f === null) continue;
    const { path, text: body } = f as Record<string, unknown>;
    if (typeof path !== 'string' || typeof body !== 'string') continue;
    const r = addFile(ws, path, body);
    if (r.ws) ws = r.ws;
  }
  if (ws.files.length === 0) return o['files'].length === 0 ? { files: [], open: [], active: undefined, autoName: false } : undefined;
  const have = new Set(ws.files.map((f) => f.path));
  const open = Array.isArray(o['open']) ? [...new Set((o['open'] as unknown[]).filter((p): p is string => typeof p === 'string' && have.has(p)))] : [];
  const wanted = typeof o['active'] === 'string' && have.has(o['active']) ? o['active'] : undefined;
  const active = wanted ?? open[0];
  return {
    files: ws.files,
    open: active !== undefined && !open.includes(active) ? [...open, active] : open,
    active,
    autoName: o['autoName'] === true && ws.files.length === 1,
  };
}

/* ------------------------------------------------------------------------------- snapshot bridge */

/** The workspace as a project snapshot, through the same ignore rules and limits as a folder or a ZIP. */
export async function snapshotFromWorkspace(ws: WorkspaceData): Promise<BuildResult> {
  const entries: RawEntry[] = ws.files.map((f) => {
    const bytes = enc.encode(f.text);
    return { path: f.path, size: bytes.length, load: async () => bytes };
  });
  return buildSnapshot({ type: 'paste', language: workspaceLanguage(ws.files) }, entries);
}

/** The text files of a loaded project, to open it in the editor. Binaries (firmware, images) are left out. */
export async function filesFromSnapshot(snapshot: RepoSnapshot): Promise<{ files: WsFile[]; skipped: number }> {
  const files: WsFile[] = [];
  let skipped = 0;
  let total = 0;
  for (const f of snapshot.files) {
    if (files.length >= WS_LIMITS.maxFiles || !isTextCandidate(f.path, f.size, WS_LIMITS.maxFileBytes)) {
      skipped++;
      continue;
    }
    let text = f.text;
    if (text === undefined && f.load) {
      try {
        text = decodeText(await f.load());
      } catch {
        text = undefined;
      }
    }
    if (text === undefined || total + byteLength(text) > WS_LIMITS.maxTotalBytes) {
      skipped++;
      continue;
    }
    total += byteLength(text);
    files.push({ path: f.path, text: normalizeEol(text) });
  }
  return { files, skipped };
}

/* -------------------------------------------------------------------------------------- templates */

export type TemplateKind = 'micropython' | 'arduino';

/**
 * Starter files. They use no pins at all: the on-board LED pin differs between boards (and GPIO2, the usual guess,
 * is a strapping pin on the ESP32 and the C3), so the templates only talk over the serial port, using APIs that exist
 * on every ESP32 (MicroPython's `machine`, the Arduino-ESP32 core's `ESP` object).
 */
export function template(kind: TemplateKind, lang: 'es' | 'en'): WsFile {
  const es = lang === 'es';
  if (kind === 'arduino') {
    return {
      path: DEFAULT_INO,
      text: [
        `// ${es ? 'Saludo por el puerto serie cada segundo' : 'A greeting over the serial port every second'}`,
        'void setup() {',
        '  Serial.begin(115200);',
        '}',
        '',
        'void loop() {',
        `  Serial.printf("${es ? 'Hola desde un %s, %lu ms encendido' : 'Hello from an %s, up for %lu ms'}\\n", ESP.getChipModel(), millis());`,
        '  delay(1000);',
        '}',
        '',
      ].join('\n'),
    };
  }
  return {
    path: DEFAULT_PY,
    text: [
      `# ${es ? 'Saludo por la consola cada segundo' : 'A greeting on the console every second'}`,
      'import machine',
      'import time',
      'import ubinascii',
      '',
      'uid = ubinascii.hexlify(machine.unique_id()).decode()',
      'while True:',
      `    print("${es ? 'Hola desde' : 'Hello from'}", uid, machine.freq() // 1000000, "MHz", time.ticks_ms(), "ms")`,
      '    time.sleep(1)',
      '',
    ].join('\n'),
  };
}

/** Adds a template. On the untouched starting file it replaces it; otherwise it gets a free name. */
export function addTemplate(ws: WorkspaceData, kind: TemplateKind, lang: 'es' | 'en'): Edit {
  const t = template(kind, lang);
  const base = isPristine(ws) ? { files: [], open: [], active: undefined, autoName: false } : ws;
  return addFile(base, uniquePath(t.path, base.files.map((f) => f.path)), t.text);
}
