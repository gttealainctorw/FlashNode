import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repoEn, repoEs } from '../i18n/repo';
import { DEFAULT_INO, serialize } from '../lib/editor/workspace';

class MemoryStorage {
  data = new Map<string, string>();
  fail = false;
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.fail) throw new DOMException('quota', 'QuotaExceededError');
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
}

let storage: MemoryStorage;
let session: MemoryStorage;

async function load(): Promise<typeof import('./editor.svelte')> {
  vi.resetModules();
  return import('./editor.svelte');
}

beforeEach(() => {
  storage = new MemoryStorage();
  session = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', session);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('editor store', () => {
  it('starts with an empty main.py when there is no draft', async () => {
    const m = await load();
    expect(m.editor.ws.files).toEqual([{ path: 'main.py', text: '' }]);
    expect(m.editor.draft).toBe('saved');
  });

  it('restores the draft saved by an earlier visit', async () => {
    storage.setItem('flashnode.editor.v1', serialize({ files: [{ path: 'lib/x.py', text: 'y = 1\n' }], open: ['lib/x.py'], active: 'lib/x.py', autoName: false }));
    const m = await load();
    expect(m.editor.ws.active).toBe('lib/x.py');
    expect(m.editor.ws.files[0]!.text).toBe('y = 1\n');
  });

  it('ignores a corrupt draft', async () => {
    storage.setItem('flashnode.editor.v1', '{broken');
    const m = await load();
    expect(m.editor.ws.files.map((f) => f.path)).toEqual(['main.py']);
  });

  it('saves the draft shortly after an edit, and at once on demand', async () => {
    const m = await load();
    m.editText('main.py', 'print(1)\n');
    expect(m.editor.draft).toBe('pending');
    expect(storage.getItem(m.DRAFT_KEY)).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(m.editor.draft).toBe('saved');
    expect(JSON.parse(storage.getItem(m.DRAFT_KEY)!).files[0].text).toBe('print(1)\n');
    m.editText('main.py', 'print(2)\n');
    expect(m.saveDraft()).toBe(true);
    expect(JSON.parse(storage.getItem(m.DRAFT_KEY)!).files[0].text).toBe('print(2)\n');
  });

  it('reports when the browser refuses to store the draft', async () => {
    const m = await load();
    storage.fail = true;
    m.editText('main.py', 'x = 1\n');
    expect(m.saveDraft()).toBe(false);
    expect(m.editor.draft).toBe('failed');
  });

  it('"this tab only" moves the draft to sessionStorage and deletes it from localStorage', async () => {
    const m = await load();
    expect(m.editor.remember).toBe(true);
    m.editText('main.py', 'WIFI_PASS = "x"\n');
    m.saveDraft();
    expect(storage.getItem(m.DRAFT_KEY)).not.toBeNull();
    m.setRemember(false);
    expect(storage.getItem(m.DRAFT_KEY)).toBeNull();
    expect(storage.getItem(m.REMEMBER_KEY)).toBe('0');
    expect(JSON.parse(session.getItem(m.DRAFT_KEY)!).files[0].text).toBe('WIFI_PASS = "x"\n');
    m.editText('main.py', 'y = 1\n');
    vi.advanceTimersByTime(1000);
    expect(storage.getItem(m.DRAFT_KEY)).toBeNull();
    // A later visit reads the choice and the tab's draft.
    const again = await load();
    expect(again.editor.remember).toBe(false);
    expect(again.editor.ws.files[0]!.text).toBe('y = 1\n');
    again.setRemember(true);
    expect(session.getItem(again.DRAFT_KEY)).toBeNull();
    expect(storage.getItem(again.DRAFT_KEY)).not.toBeNull();
  });

  it('editText returns the new path when a pasted sketch renames the lone file', async () => {
    const m = await load();
    expect(m.editText('main.py', 'void setup() {}\nvoid loop() {}\n')).toBe(DEFAULT_INO);
    expect(m.editor.ws.active).toBe(DEFAULT_INO);
    expect(m.editText(DEFAULT_INO, 'void setup() { }\nvoid loop() {}\n')).toBe(DEFAULT_INO);
  });

  it('turns explorer problems into i18n keys and clears them on success', async () => {
    const m = await load();
    expect(m.newFile('../x.py')).toBe(false);
    expect(m.editor.problem).toBe('editor.problem.unsafe');
    expect(m.newFile('lib/ok.py')).toBe(true);
    expect(m.editor.problem).toBeUndefined();
    expect(m.rename('lib/ok.py', 'main.py')).toBe(false);
    expect(m.editor.problem).toBe('editor.problem.exists');
  });

  it('templates, imports and clearing bump the revision so the editor reloads', async () => {
    const m = await load();
    const r0 = m.editor.revision;
    m.useTemplate('arduino', 'es');
    expect(m.editor.ws.active).toBe(DEFAULT_INO);
    expect(m.importLocal([{ path: 'notes.txt', text: 'hola' }])).toEqual({ added: 1, rejected: 0 });
    m.clearWorkspace();
    expect(m.editor.ws.files.map((f) => f.path)).toEqual(['main.py']);
    expect(m.editor.revision).toBe(r0 + 3);
  });

  it('a new file or a rename keeps the editor mounted (no revision bump), so focus and histories stay', async () => {
    const m = await load();
    const r0 = m.editor.revision;
    expect(m.newFile('lib/a.py')).toBe(true);
    expect(m.rename('lib/a.py', 'lib/b.py')).toBe(true);
    m.close('lib/b.py');
    m.open('lib/b.py');
    m.remove('lib/b.py');
    expect(m.editor.revision).toBe(r0);
  });

  it('opens a loaded project in the editor, entry file first', async () => {
    const m = await load();
    const r = await m.openSnapshot({
      source: { type: 'folder', name: 'p' },
      files: [
        { path: 'boot.py', size: 1, text: '#' },
        { path: 'main.py', size: 1, text: 'x' },
        { path: 'fw.bin', size: 2, load: async () => new Uint8Array([0, 255]) },
      ],
    });
    expect(r).toEqual({ files: 2, skipped: 1 });
    expect(m.editor.ws.active).toBe('main.py');
    expect(m.editor.ws.open).toEqual(['main.py']);
  });

  it('leaves the workspace alone when a project has no text files', async () => {
    const m = await load();
    m.editText('main.py', 'keep = 1\n');
    const r = await m.openSnapshot({ source: { type: 'zip', name: 'z' }, files: [{ path: 'a.bin', size: 1, load: async () => new Uint8Array([0]) }] });
    expect(r.files).toBe(0);
    expect(m.editor.ws.files[0]!.text).toBe('keep = 1\n');
  });
});

describe('editor strings', () => {
  const dir = join(__dirname, '..', 'panels', 'editor');
  const sources = [...readdirSync(dir).filter((f) => /\.(svelte|ts)$/.test(f)).map((f) => join(dir, f)), join(__dirname, 'editor.svelte.ts'), join(__dirname, '..', 'panels', 'project', 'SourceCard.svelte')];

  it('every literal editor key exists in Spanish and English', () => {
    const used = new Set<string>();
    for (const f of sources) for (const m of readFileSync(f, 'utf8').matchAll(/['"`]((?:editor|project)\.[a-z0-9_.-]+)['"`]/gi)) used.add(m[1]!);
    expect([...used].filter((k) => k.startsWith('editor.')).length).toBeGreaterThan(40);
    for (const key of used) {
      expect(key in repoEn, key).toBe(true);
      expect(key in repoEs, key).toBe(true);
    }
  });

  it('dynamic key families are complete', () => {
    const families = {
      'editor.problem': ['empty', 'unsafe', 'ignored', 'exists', 'folder_clash', 'too_many', 'too_large', 'import_some', 'syntax', 'unclosed', 'unmatched'],
      'editor.status': ['saved', 'pending', 'failed'],
      'editor.lang': ['python', 'cpp', 'text'],
    };
    for (const [prefix, names] of Object.entries(families)) {
      for (const n of names) {
        expect(`${prefix}.${n}` in repoEn, `${prefix}.${n}`).toBe(true);
        expect(`${prefix}.${n}` in repoEs, `${prefix}.${n}`).toBe(true);
      }
    }
  });

  it('the old Paste box strings are gone', () => {
    expect(Object.keys(repoEn).filter((k) => k.startsWith('project.paste') || k === 'project.source.paste')).toEqual([]);
  });
});
