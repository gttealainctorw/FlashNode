import { describe, expect, it } from 'vitest';
import { demoMicroPython } from '../repo/demo';
import { syntaxProblems } from './diagnostics';
import {
  addFile,
  addTemplate,
  autoNameFor,
  buildTree,
  checkPath,
  closeFile,
  deletePath,
  deserialize,
  DEFAULT_INO,
  DEFAULT_PY,
  emptyWorkspace,
  entryPath,
  filesFromSnapshot,
  hasContent,
  importFiles,
  isPristine,
  normalizeEol,
  openFile,
  renamePath,
  serialize,
  snapshotFromWorkspace,
  template,
  uniquePath,
  updateText,
  workspaceLanguage,
  WS_LIMITS,
  type WorkspaceData,
} from './workspace';

const SKETCH = '#include <WiFi.h>\nvoid setup() {\n  Serial.begin(115200);\n}\nvoid loop() {}\n';
const PY = 'import machine\nprint(machine.freq())\n';

function ws(files: Record<string, string>, active?: string): WorkspaceData {
  const list = Object.entries(files).map(([path, text]) => ({ path, text }));
  const first = active ?? list[0]?.path;
  return { files: list, open: first ? [first] : [], active: first, autoName: false };
}

const must = <T>(r: { ws?: T; problem?: string }): T => {
  expect(r.problem).toBeUndefined();
  return r.ws!;
};

describe('starting state and automatic name', () => {
  it('starts with one empty, automatically named main.py', () => {
    const w = emptyWorkspace();
    expect(w.files).toEqual([{ path: DEFAULT_PY, text: '' }]);
    expect(isPristine(w)).toBe(true);
    expect(hasContent(w)).toBe(false);
  });

  it('pasting an Arduino sketch renames the lone file to sketch/sketch.ino (like the old Paste box)', () => {
    const w = updateText(emptyWorkspace(), DEFAULT_PY, SKETCH);
    expect(w.files.map((f) => f.path)).toEqual([DEFAULT_INO]);
    expect(w.active).toBe(DEFAULT_INO);
    expect(w.open).toEqual([DEFAULT_INO]);
    expect(w.autoName).toBe(true);
  });

  it('and back to main.py when the content becomes Python', () => {
    const w = updateText(updateText(emptyWorkspace(), DEFAULT_PY, SKETCH), DEFAULT_INO, PY);
    expect(w.files.map((f) => f.path)).toEqual([DEFAULT_PY]);
  });

  it('keeps the name while the language cannot be told', () => {
    expect(autoNameFor('hola')).toBeUndefined();
    expect(updateText(emptyWorkspace(), DEFAULT_PY, 'hola').files[0]!.path).toBe(DEFAULT_PY);
  });

  it('stops renaming once the user named a file or there are several files', () => {
    const named = must(renamePath(emptyWorkspace(), DEFAULT_PY, 'app.py'));
    expect(updateText(named, 'app.py', SKETCH).files[0]!.path).toBe('app.py');
    const two = must(addFile(emptyWorkspace(), 'boot.py'));
    expect(updateText(two, DEFAULT_PY, SKETCH).files.map((f) => f.path)).toEqual([DEFAULT_PY, 'boot.py']);
  });

  it('ignores edits to unknown paths', () => {
    const w = emptyWorkspace();
    expect(updateText(w, 'nope.py', 'x')).toBe(w);
  });
});

describe('path rules', () => {
  const existing = ['main.py', 'lib/sensor.py'];

  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['../evil.py', 'unsafe'],
    ['/etc/passwd', 'unsafe'],
    ['C:/x.py', 'unsafe'],
    ['a<b.py', 'unsafe'],
    ['what?.py', 'unsafe'],
    ['.git/config', 'ignored'],
    ['node_modules/x.js', 'ignored'],
    ['MAIN.PY', 'exists'],
    ['lib', 'folder_clash'],
    ['main.py/x.py', 'folder_clash'],
  ])('%j -> %s', (raw, problem) => {
    expect(checkPath(raw, existing)).toEqual({ ok: false, problem });
  });

  it('normalises good names', () => {
    expect(checkPath('  lib\\display.py ', existing)).toEqual({ ok: true, path: 'lib/display.py' });
    expect(checkPath('./boot.py', existing)).toEqual({ ok: true, path: 'boot.py' });
  });

  it('a file may keep its own name on rename', () => {
    expect(checkPath('main.py', existing, 'main.py')).toEqual({ ok: true, path: 'main.py' });
  });

  it('refuses a file over the file count limit', () => {
    const many = Array.from({ length: WS_LIMITS.maxFiles }, (_, i) => `f${i}.py`);
    expect(checkPath('one-more.py', many)).toEqual({ ok: false, problem: 'too_many' });
  });

  it('finds free names, keeping an Arduino sketch folder in step with its .ino', () => {
    expect(uniquePath('main.py', ['main.py'])).toBe('main_2.py');
    expect(uniquePath('main.py', ['main.py', 'main_2.py'])).toBe('main_3.py');
    expect(uniquePath('lib/a.py', ['lib/a.py'])).toBe('lib/a_2.py');
    expect(uniquePath(DEFAULT_INO, [DEFAULT_INO])).toBe('sketch_2/sketch_2.ino');
    expect(uniquePath('README', ['README'])).toBe('README_2');
    expect(uniquePath('free.py', ['main.py'])).toBe('free.py');
  });
});

describe('files, tabs and folders', () => {
  it('adds a file, opens it and makes it active', () => {
    const w = must(addFile(ws({ 'main.py': PY }), 'lib/util.py', 'x = 1\r\n'));
    expect(w.active).toBe('lib/util.py');
    expect(w.open).toEqual(['main.py', 'lib/util.py']);
    expect(w.files.find((f) => f.path === 'lib/util.py')!.text).toBe('x = 1\n');
  });

  it('refuses text over the limits', () => {
    expect(addFile(ws({}), 'big.py', 'x'.repeat(WS_LIMITS.maxFileBytes + 1)).problem).toBe('too_large');
    const half = 'y'.repeat(WS_LIMITS.maxFileBytes);
    const w = ws({ 'a.py': half, 'b.py': half });
    expect(addFile(w, 'c.py', 'z').problem).toBe('too_large');
  });

  it('renames a file and keeps tabs and the active file', () => {
    const w = must(renamePath(ws({ 'main.py': PY, 'b.py': '' }, 'main.py'), 'main.py', 'app/main.py'));
    expect(w.files.map((f) => f.path)).toEqual(['app/main.py', 'b.py']);
    expect(w.active).toBe('app/main.py');
    expect(w.open).toEqual(['app/main.py']);
  });

  it('renames a whole folder', () => {
    const start = { ...ws({ 'lib/a.py': '1', 'lib/sub/b.py': '2', 'main.py': PY }, 'lib/a.py'), open: ['lib/a.py', 'main.py'] };
    const w = must(renamePath(start, 'lib', 'drivers'));
    expect(w.files.map((f) => f.path)).toEqual(['drivers/a.py', 'drivers/sub/b.py', 'main.py']);
    expect(w.open).toEqual(['drivers/a.py', 'main.py']);
    expect(w.active).toBe('drivers/a.py');
  });

  it('refuses a rename onto another file or an unsafe name', () => {
    const w = ws({ 'a.py': '', 'b.py': '' });
    expect(renamePath(w, 'a.py', 'b.py').problem).toBe('exists');
    expect(renamePath(w, 'a.py', '../a.py').problem).toBe('unsafe');
    expect(renamePath(w, 'a.py', '').problem).toBe('empty');
    expect(renamePath(w, 'zzz.py', 'c.py').problem).toBe('empty');
  });

  it('deletes a file and moves to the neighbouring tab', () => {
    const start = { ...ws({ 'a.py': '', 'b.py': '', 'c.py': '' }, 'b.py'), open: ['a.py', 'b.py', 'c.py'] };
    const w = deletePath(start, 'b.py');
    expect(w.files.map((f) => f.path)).toEqual(['a.py', 'c.py']);
    expect(w.active).toBe('c.py');
    expect(w.open).toEqual(['a.py', 'c.py']);
  });

  it('deletes a folder with everything inside', () => {
    const w = deletePath(ws({ 'lib/a.py': '', 'lib/b/c.py': '', 'library.py': '' }, 'lib/a.py'), 'lib');
    expect(w.files.map((f) => f.path)).toEqual(['library.py']);
    expect(w.active).toBe('library.py');
  });

  it('can end with no files at all', () => {
    const w = deletePath(ws({ 'a.py': '' }), 'a.py');
    expect(w.files).toEqual([]);
    expect(w.active).toBeUndefined();
  });

  it('closing a tab focuses the one on the right, then the left; files stay', () => {
    const start = { ...ws({ 'a.py': '', 'b.py': '', 'c.py': '' }, 'b.py'), open: ['a.py', 'b.py', 'c.py'] };
    expect(closeFile(start, 'b.py').active).toBe('c.py');
    const last = closeFile({ ...start, active: 'c.py' }, 'c.py');
    expect(last.active).toBe('b.py');
    expect(last.files).toHaveLength(3);
    const none = closeFile(closeFile(closeFile(start, 'a.py'), 'b.py'), 'c.py');
    expect(none.open).toEqual([]);
    expect(none.active).toBeUndefined();
    expect(openFile(none, 'a.py')).toMatchObject({ open: ['a.py'], active: 'a.py' });
  });

  it('builds the explorer tree folders first, sorted naturally', () => {
    const tree = buildTree(['main.py', 'lib/z.py', 'lib/a10.py', 'lib/a2.py', 'boot.py', 'assets/x/y.txt']);
    expect(tree.map((n) => `${n.kind}:${n.path}`)).toEqual(['dir:assets', 'dir:lib', 'file:boot.py', 'file:main.py']);
    const lib = tree[1]!;
    expect(lib.kind === 'dir' && lib.children.map((c) => c.name)).toEqual(['a2.py', 'a10.py', 'z.py']);
  });
});

describe('entry file and language', () => {
  it.each([
    [{ 'boot.py': '', 'main.py': '' }, 'main.py', 'python'],
    [{ 'code.py': '' }, 'code.py', 'python'],
    [{ 'sketch/sketch.ino': '', 'sketch/util.h': '' }, 'sketch/sketch.ino', 'arduino'],
    [{ 'boot.py': '', 'app.py': '' }, 'app.py', 'python'],
    [{ 'notes.txt': '' }, undefined, 'unknown'],
  ] as const)('%j', (files, entry, language) => {
    const list = Object.keys(files).map((path) => ({ path, text: '' }));
    expect(entryPath(list)).toBe(entry);
    expect(workspaceLanguage(list)).toBe(language);
  });
});

describe('importing files', () => {
  it('replaces the untouched starting file', () => {
    const r = importFiles(emptyWorkspace(), [{ path: 'main.py', text: PY }, { path: 'lib/x.py', text: '' }]);
    expect(r.ws.files.map((f) => f.path)).toEqual(['main.py', 'lib/x.py']);
    expect(r.added).toEqual(['main.py', 'lib/x.py']);
    expect(r.ws.active).toBe('main.py');
    expect(r.ws.autoName).toBe(false);
  });

  it('gives conflicting names a suffix and refuses unsafe paths', () => {
    const r = importFiles(ws({ 'main.py': PY }), [{ path: 'main.py', text: 'x' }, { path: '../up.py', text: '' }]);
    expect(r.added).toEqual(['main_2.py']);
    expect(r.rejected).toBe(1);
  });

  it('returns the workspace unchanged when nothing was added', () => {
    const w = ws({ 'main.py': PY });
    expect(importFiles(w, [{ path: '/abs.py', text: '' }]).ws).toBe(w);
  });

  it('normalises Windows line endings', () => {
    expect(normalizeEol('a\r\nb\rc\n')).toBe('a\nb\nc\n');
  });
});

describe('draft persistence', () => {
  it('round-trips', () => {
    const w = { ...ws({ 'main.py': PY, 'lib/x.py': 'y = 2\n' }, 'lib/x.py'), open: ['main.py', 'lib/x.py'] };
    expect(deserialize(serialize(w))).toEqual(w);
    const auto = updateText(emptyWorkspace(), DEFAULT_PY, SKETCH);
    expect(deserialize(serialize(auto))).toEqual(auto);
  });

  it('keeps an empty workspace empty', () => {
    expect(deserialize(serialize({ files: [], open: [], active: undefined, autoName: false }))).toEqual({ files: [], open: [], active: undefined, autoName: false });
  });

  it.each(['', 'not json', '[]', '{"v":2,"files":[]}', '{"v":1}', 'null', '{"v":1,"files":[{"path":"../x","text":""}]}'])('rejects %j', (raw) => {
    expect(deserialize(raw)).toBeUndefined();
  });

  it('drops unsafe or malformed entries and stale tabs from a tampered draft', () => {
    const raw = JSON.stringify({
      v: 1,
      files: [{ path: 'ok.py', text: 'a' }, { path: '/etc/x', text: 'b' }, { path: 5, text: 'c' }, { path: 'ok.py', text: 'dup' }, null],
      open: ['ok.py', 'ghost.py', 7],
      active: 'ghost.py',
      autoName: true,
    });
    expect(deserialize(raw)).toEqual({ files: [{ path: 'ok.py', text: 'a' }], open: ['ok.py'], active: 'ok.py', autoName: true });
  });

  it('never restores more than the limits allow', () => {
    const files = Array.from({ length: WS_LIMITS.maxFiles + 20 }, (_, i) => ({ path: `f${i}.py`, text: '' }));
    expect(deserialize(JSON.stringify({ v: 1, files, open: [], active: null, autoName: false }))!.files).toHaveLength(WS_LIMITS.maxFiles);
  });
});

describe('snapshot bridge', () => {
  it('turns the workspace into a paste snapshot with the language of the entry file', async () => {
    const r = await snapshotFromWorkspace(ws({ 'main.py': PY, 'lib/x.py': 'y = 1\n' }));
    expect(r.snapshot.source).toEqual({ type: 'paste', language: 'python' });
    expect(r.snapshot.files.map((f) => f.path)).toEqual(['lib/x.py', 'main.py']);
    expect(r.snapshot.files.find((f) => f.path === 'main.py')!.text).toBe(PY);
    const bytes = await r.snapshot.files[0]!.load!();
    expect(new TextDecoder().decode(bytes)).toBe('y = 1\n');
    expect(r.skipped).toEqual([]);
  });

  it('an Arduino sketch is analysed as Arduino', async () => {
    const r = await snapshotFromWorkspace(updateText(emptyWorkspace(), DEFAULT_PY, SKETCH));
    expect(r.snapshot.source).toEqual({ type: 'paste', language: 'arduino' });
    expect(r.snapshot.files[0]!.path).toBe(DEFAULT_INO);
  });

  it('opens the text files of a loaded project and leaves binaries out', async () => {
    const snapshot = {
      source: { type: 'zip', name: 'p.zip' } as const,
      files: [
        { path: 'main.py', size: 3, text: 'x=1' },
        { path: 'lib/lazy.py', size: 5, load: async () => new TextEncoder().encode('y = 2\r\n') },
        { path: 'firmware.bin', size: 4, load: async () => new Uint8Array([0, 1, 2, 3]) },
        { path: 'image.png', size: 4, load: async () => new Uint8Array([137, 80, 78, 71]) },
      ],
    };
    const r = await filesFromSnapshot(snapshot);
    expect(r.files).toEqual([
      { path: 'main.py', text: 'x=1' },
      { path: 'lib/lazy.py', text: 'y = 2\n' },
    ]);
    expect(r.skipped).toBe(2);
  });

  it('the MicroPython demo opens in the editor with every file', async () => {
    const snap = demoMicroPython();
    const r = await filesFromSnapshot(snap);
    expect(r.files.length).toBeGreaterThan(0);
    expect(r.files.map((f) => f.path)).toContain('main.py');
  });
});

describe('templates', () => {
  it.each(['es', 'en'] as const)('use no pins and are valid code (%s)', (lang) => {
    const py = template('micropython', lang);
    const ino = template('arduino', lang);
    expect(py.path).toBe(DEFAULT_PY);
    expect(ino.path).toBe(DEFAULT_INO);
    for (const t of [py, ino]) {
      expect(t.text).not.toMatch(/Pin\s*\(|pinMode|GPIO|digitalWrite/);
      expect(t.text.endsWith('\n')).toBe(true);
    }
    expect(syntaxProblems(py.text, 'python')).toEqual([]);
    expect(autoNameFor(py.text)).toBe(DEFAULT_PY);
    expect(autoNameFor(ino.text)).toBe(DEFAULT_INO);
    expect(ino.text).toContain('\\n"');
  });

  it('replaces the starting file, else picks a free name', () => {
    const first = must(addTemplate(emptyWorkspace(), 'micropython', 'es'));
    expect(first.files.map((f) => f.path)).toEqual([DEFAULT_PY]);
    const second = must(addTemplate(first, 'micropython', 'es'));
    expect(second.files.map((f) => f.path)).toEqual([DEFAULT_PY, 'main_2.py']);
    const sketch = must(addTemplate(second, 'arduino', 'en'));
    expect(sketch.active).toBe(DEFAULT_INO);
  });
});
