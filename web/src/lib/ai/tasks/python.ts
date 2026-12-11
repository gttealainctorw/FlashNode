/** Small deterministic helpers for MicroPython source: light lint, import analysis and traceback parsing. */

export interface LintIssue {
  readonly line: number;
  readonly es: string;
  readonly en: string;
}

/** Cheap structural checks (no full parser): brackets, triple quotes, tabs/spaces, missing indented block. */
export function lintPython(code: string): LintIssue[] {
  const issues: LintIssue[] = [];
  if (!code.trim()) return [{ line: 1, es: 'el archivo está vacío', en: 'the file is empty' }];
  const text = code.replace(/\r\n?/g, '\n');
  const stack: { ch: string; line: number }[] = [];
  const closeOf: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  let line = 1;
  let i = 0;
  let tripleStart = -1;
  let bad = false;
  while (i < text.length && !bad) {
    const c = text[i]!;
    if (c === '\n') {
      line++;
      i++;
      continue;
    }
    if (c === '#') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const triple = text.startsWith(c.repeat(3), i);
      if (triple) {
        const startLine = line;
        const end = findTripleEnd(text, i + 3, c);
        if (end < 0) {
          issues.push({ line: startLine, es: 'comillas triples sin cerrar', en: 'unterminated triple-quoted string' });
          tripleStart = startLine;
          bad = true;
          break;
        }
        for (let k = i; k < end; k++) if (text[k] === '\n') line++;
        i = end;
        continue;
      }
      i++;
      while (i < text.length && text[i] !== c && text[i] !== '\n') {
        if (text[i] === '\\') i++;
        i++;
      }
      if (text[i] === c) i++;
      else issues.push({ line, es: 'cadena de texto sin cerrar', en: 'unterminated string' });
      continue;
    }
    if (c === '(' || c === '[' || c === '{') stack.push({ ch: c, line });
    else if (c === ')' || c === ']' || c === '}') {
      const top = stack.pop();
      if (!top || closeOf[top.ch] !== c) {
        issues.push({ line, es: `"${c}" sin pareja`, en: `unmatched "${c}"` });
        bad = true;
      }
    }
    i++;
  }
  if (!bad && stack.length) {
    const top = stack[stack.length - 1]!;
    issues.push({ line: top.line, es: `"${top.ch}" sin cerrar`, en: `unclosed "${top.ch}"` });
  }
  void tripleStart;

  // Indentation: tabs mixed with spaces, and a block opener without an indented body.
  const lines = text.split('\n');
  let hasTab = false;
  let hasSpace = false;
  for (let n = 0; n < lines.length; n++) {
    const l = lines[n]!;
    const m = /^([ \t]+)\S/.exec(l);
    if (m) {
      if (m[1]!.includes('\t')) hasTab = true;
      if (m[1]!.includes(' ')) hasSpace = true;
    }
  }
  if (hasTab && hasSpace) issues.push({ line: 1, es: 'mezcla tabuladores y espacios al sangrar', en: 'mixes tabs and spaces for indentation' });
  if (!bad) {
    for (let n = 0; n < lines.length; n++) {
      const l = lines[n]!;
      if (/^\s*(def|class|if|elif|else|for|while|try|except|finally|with)\b.*:\s*(#.*)?$/.test(l)) {
        const indent = /^\s*/.exec(l)![0].length;
        let k = n + 1;
        while (k < lines.length && (lines[k]!.trim() === '' || lines[k]!.trim().startsWith('#'))) k++;
        const nextIndent = k < lines.length ? /^\s*/.exec(lines[k]!)![0].length : -1;
        if (k >= lines.length || nextIndent <= indent) issues.push({ line: n + 1, es: 'falta el bloque sangrado después de ":"', en: 'missing indented block after ":"' });
      }
    }
  }
  return issues.slice(0, 8);
}

function findTripleEnd(text: string, from: number, q: string): number {
  const mark = q.repeat(3);
  for (let i = from; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text.startsWith(mark, i)) return i + 3;
  }
  return -1;
}

/** Modules that ship inside stock MicroPython builds (ESP32 port). Source: MicroPython library reference. */
export const MICROPYTHON_BUILTIN = new Set([
  'machine', 'time', 'utime', 'network', 'os', 'uos', 'sys', 'usys', 'json', 'ujson', 'binascii', 'ubinascii', 'struct', 'ustruct', 'gc', 'micropython',
  'esp', 'esp32', 'neopixel', 'dht', 'onewire', 'ds18x20', 'socket', 'usocket', 'select', 'uselect', 'random', 'urandom', 'math', 'cmath', 'collections',
  'ucollections', 'array', 'uarray', 're', 'ure', 'hashlib', 'uhashlib', 'cryptolib', 'io', 'uio', 'errno', 'uerrno', 'framebuf', 'bluetooth', 'ubluetooth',
  'asyncio', 'uasyncio', '_thread', 'uctypes', 'btree', 'ssl', 'ussl', 'websocket', 'uwebsocket', 'heapq', 'uheapq', 'deflate', 'espnow', 'platform', 'vfs',
  'lwip', 'rp2', 'sdcard', 'ntptime', 'webrepl', 'webrepl_setup', 'upip', 'upysh', 'builtins', '__future__', 'ucryptolib', 'gzip', 'zlib', 'uzlib', 'inisetup',
]);

/** Frozen into many (not all) ESP32 builds via the networking bundle: not flagged, but a missing one shows up as ImportError. */
export const LIKELY_FROZEN = new Set(['umqtt', 'urequests', 'requests', 'mip']);

export function importedModules(sources: readonly string[]): string[] {
  const mods = new Set<string>();
  for (const src of sources) {
    for (const m of src.matchAll(/^[ \t]*import[ \t]+([A-Za-z_][\w.]*(?:[ \t]+as[ \t]+\w+)?(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*(?:[ \t]+as[ \t]+\w+)?)*)/gm)) {
      for (const part of m[1]!.split(',')) {
        const name = part.trim().split(/\s+/)[0]!;
        mods.add(name.split('.')[0]!);
      }
    }
    for (const m of src.matchAll(/^[ \t]*from[ \t]+([A-Za-z_][\w.]*)[ \t]+import\b/gm)) mods.add(m[1]!.split('.')[0]!);
  }
  return [...mods].sort();
}

/** Imports that are neither stock MicroPython, likely frozen, nor local files of the project. */
export function libsNeeded(mods: readonly string[], localPaths: readonly string[]): string[] {
  const local = new Set<string>();
  for (const p of localPaths) {
    const parts = p.split('/');
    const file = parts[parts.length - 1]!.replace(/\.py$/, '');
    local.add(file);
    if (parts.length > 1) local.add(parts[0]!);
    if (parts[0] === 'lib' && parts.length > 2) local.add(parts[1]!);
  }
  return mods.filter((m) => !MICROPYTHON_BUILTIN.has(m) && !LIKELY_FROZEN.has(m) && !local.has(m));
}

export interface TracebackFrame {
  readonly file: string;
  readonly line: number;
  readonly fn?: string;
}

export interface ParsedTraceback {
  readonly errorType: string;
  readonly message: string;
  readonly frames: readonly TracebackFrame[];
  /** Innermost frame that belongs to user code (a .py file that is not frozen/builtin), when found. */
  readonly userFrame?: TracebackFrame;
}

/** Parses the LAST MicroPython/CPython traceback in `text`. Returns undefined when there is none. */
export function parseTraceback(text: string): ParsedTraceback | undefined {
  const norm = text.replace(/\r\n?/g, '\n');
  const start = norm.lastIndexOf('Traceback (most recent call last):');
  const block = start >= 0 ? norm.slice(start) : norm;
  const frames: TracebackFrame[] = [];
  for (const m of block.matchAll(/File "([^"]+)", line (\d+)(?:, in ([^\n]+))?/g)) {
    frames.push({ file: m[1]!, line: Number(m[2]), ...(m[3] ? { fn: m[3].trim() } : {}) });
  }
  const lines = block.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '');
  let errorType = '';
  let message = '';
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^([A-Za-z_][\w.]*(?:Error|Exception|Interrupt|Exit|Iteration|Warning)|OSError|MemoryError|AssertionError)(?::\s*(.*))?$/.exec(lines[i]!.trim());
    if (m) {
      errorType = m[1]!;
      message = m[2] ?? '';
      break;
    }
  }
  if (!errorType && frames.length === 0) return undefined;
  const userFrame = [...frames].reverse().find((f) => /\.py$/.test(f.file) && !/^(\/?(lib|frozen)\/|<)/.test(f.file));
  return { errorType, message, frames, ...(userFrame ? { userFrame } : {}) };
}
