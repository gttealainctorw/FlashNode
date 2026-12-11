import type { RepoSnapshot } from '../../lib/contracts';
import type { TextFile } from '../../lib/ai';

const PY = /\.py$/i;
const SKETCH = /\.(ino|pde|cpp|c|h|hpp)$/i;

/** Text files of the snapshot that match `re` (files without loaded text are skipped). */
export function textFiles(snapshot: RepoSnapshot, re: RegExp = /./, overlay?: ReadonlyMap<string, string>): TextFile[] {
  const out: TextFile[] = [];
  for (const f of snapshot.files) {
    if (!re.test(f.path)) continue;
    const text = overlay?.get(f.path) ?? f.text;
    if (text !== undefined) out.push({ path: f.path, text });
  }
  for (const [path, text] of overlay ?? []) if (re.test(path) && !out.some((o) => o.path === path)) out.push({ path, text });
  return out;
}

export const pythonFiles = (s: RepoSnapshot, overlay?: ReadonlyMap<string, string>): TextFile[] => textFiles(s, PY, overlay);
export const sketchFiles = (s: RepoSnapshot): TextFile[] => textFiles(s, SKETCH);
/** Files whose pins the AI may adapt: MicroPython and Arduino sources. */
export const codeFiles = (s: RepoSnapshot, overlay?: ReadonlyMap<string, string>): TextFile[] => textFiles(s, /\.(py|ino|pde|cpp|c|h|hpp)$/i, overlay);

export async function fileToBase64(file: File): Promise<{ mime: string; base64: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { mime: file.type, base64: btoa(bin) };
}
