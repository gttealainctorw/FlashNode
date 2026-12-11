/**
 * MicroPython / CircuitPython projects: what to upload and where, which values the user must provide
 * (Wi-Fi, tokens...), and which GPIOs the code uses. All deterministic regex work on already-loaded text.
 */
import type { ConfigField, PinUse, RepoFile, RepoSnapshot } from '../contracts';
import type { Lang, PlanNote } from './errors';
import { basename, extname } from './snapshot';

// ---------------------------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------------------------

export const UPLOAD_LIMITS = {
  maxCodeBytes: 512 * 1024,
  maxDataBytes: 256 * 1024,
  maxTotalBytes: 2 * 1024 * 1024,
  warnTotalBytes: 1_300_000,
} as const;

const CODE_EXT = new Set(['py', 'mpy']);
const DATA_EXT = new Set(['json', 'html', 'css', 'txt', 'csv', 'js', 'toml']);
const SKIP_DIRS = new Set(['.github', '.git', '.vscode', '.idea', 'tests', 'test', 'docs', 'doc', 'examples', 'example', 'demo', 'demos', 'tools', 'hardware', 'pcb', 'images', 'img', 'assets', 'datasheets', '__pycache__']);
const SKIP_FILE = /^(readme.*|license.*|licence.*|copying.*|changelog.*|contributing.*|authors.*|setup\.py|setup\.cfg|pyproject\.toml|requirements.*\.txt|package(-lock)?\.json|tsconfig\.json|conftest\.py|makefile|\.gitignore|\.gitattributes|manifest\.py|.*\.ipynb|test_.*\.py|.*_test\.py)$/i;

export interface UploadItem {
  readonly devicePath: string;
  readonly file: RepoFile;
}

export type UploadSkipReason = 'not_project_file' | 'docs_or_tests' | 'too_large' | 'over_budget' | 'outside_root';

export interface UploadPlan {
  /** Project root inside the snapshot ('' = top level). */
  readonly root: string;
  readonly mode: 'app' | 'library';
  readonly uploads: readonly UploadItem[];
  readonly skipped: readonly { readonly path: string; readonly reason: UploadSkipReason }[];
  /** Device path of the file that starts the program (main.py / code.py), if any. */
  readonly entry: string | undefined;
  /** examples/*.py that could serve as the entry when the repo is a library. */
  readonly entryCandidates: readonly string[];
  readonly totalBytes: number;
  readonly notes: readonly PlanNote[];
}

const under = (path: string, root: string): string | null => (root === '' ? path : path.startsWith(root + '/') ? path.slice(root.length + 1) : null);

export function planUploads(snapshot: RepoSnapshot, kind: 'micropython' | 'circuitpython', rootHint?: string): UploadPlan {
  const files = snapshot.files;
  const marker = kind === 'circuitpython' ? /^(code|main)\.py$/i : /^(main|boot)\.py$/i;
  let root = rootHint;
  if (root === undefined) {
    const m = files
      .filter((f) => marker.test(basename(f.path)))
      .sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0];
    root = m ? (m.path.includes('/') ? m.path.slice(0, m.path.lastIndexOf('/')) : '') : '';
  }
  const hasEntry = files.some((f) => {
    const rel = under(f.path, root!);
    return rel !== null && !rel.includes('/') && marker.test(rel);
  });
  const mode: 'app' | 'library' = hasEntry ? 'app' : 'library';
  const notes: PlanNote[] = [];

  const skipped: { path: string; reason: UploadSkipReason }[] = [];
  const candidates: UploadItem[] = [];
  const candidatesRel: string[] = [];
  const entryCandidates: string[] = [];

  for (const f of files) {
    const rel = under(f.path, root);
    if (rel === null) {
      skipped.push({ path: f.path, reason: 'outside_root' });
      continue;
    }
    const parts = rel.split('/');
    const name = parts[parts.length - 1]!;
    const dirs = parts.slice(0, -1);
    if (mode === 'library' && dirs[0] && /^examples?$/i.test(dirs[0]) && extname(name) === 'py' && !SKIP_FILE.test(name)) entryCandidates.push(f.path);
    if (dirs.some((d) => SKIP_DIRS.has(d.toLowerCase()) || d.startsWith('.')) || SKIP_FILE.test(name) || name.startsWith('.')) {
      skipped.push({ path: f.path, reason: dirs.some((d) => SKIP_DIRS.has(d.toLowerCase())) || SKIP_FILE.test(name) ? 'docs_or_tests' : 'not_project_file' });
      continue;
    }
    const ext = extname(name);
    const isCode = CODE_EXT.has(ext);
    if (!isCode && !DATA_EXT.has(ext)) {
      skipped.push({ path: f.path, reason: 'not_project_file' });
      continue;
    }
    if (f.size > (isCode ? UPLOAD_LIMITS.maxCodeBytes : UPLOAD_LIMITS.maxDataBytes)) {
      skipped.push({ path: f.path, reason: 'too_large' });
      continue;
    }
    if (mode === 'library') {
      // top-level modules and importable packages (folders with __init__.py) go to /lib
      const top = dirs[0];
      const isPackage = top !== undefined && files.some((x) => x.path === (root ? `${root}/` : '') + `${top}/__init__.py`);
      if (!(dirs.length === 0 ? isCode : isPackage && (isCode || DATA_EXT.has(ext)))) {
        skipped.push({ path: f.path, reason: 'not_project_file' });
        continue;
      }
      candidates.push({ devicePath: '/lib/' + rel, file: f });
      candidatesRel.push(rel);
      continue;
    }
    candidates.push({ devicePath: '/' + rel, file: f });
    candidatesRel.push(rel);
  }

  // Order: boot.py, main.py/code.py last-ish does not matter for upload, but stable order helps diffs.
  candidates.sort((a, b) => a.devicePath.localeCompare(b.devicePath));

  const uploads: UploadItem[] = [];
  let total = 0;
  for (const c of candidates) {
    if (total + c.file.size > UPLOAD_LIMITS.maxTotalBytes) {
      skipped.push({ path: c.file.path, reason: 'over_budget' });
      continue;
    }
    total += c.file.size;
    uploads.push(c);
  }
  if (skipped.some((s) => s.reason === 'over_budget')) notes.push({ severity: 'warning', code: 'upload_over_budget', params: { max: UPLOAD_LIMITS.maxTotalBytes } });
  else if (total > UPLOAD_LIMITS.warnTotalBytes) notes.push({ severity: 'warning', code: 'upload_big', params: { bytes: total } });
  if (mode === 'library') notes.push({ severity: 'info', code: 'library_no_entry' });

  const entryName = kind === 'circuitpython' ? ['code.py', 'main.py'] : ['main.py'];
  const entry = mode === 'app' ? entryName.map((n) => '/' + n).find((p) => uploads.some((u) => u.devicePath === p)) : undefined;
  return { root, mode, uploads, skipped, entry, entryCandidates, totalBytes: total, notes };
}

// ---------------------------------------------------------------------------------------------
// Config fields
// ---------------------------------------------------------------------------------------------

export interface DetectedConfig extends ConfigField {
  readonly line: number;
  /** Variable / key name as written in the source. */
  readonly symbol: string;
  readonly style: 'python' | 'dict' | 'define' | 'c-const' | 'toml' | 'json';
}

const CONFIG_NAME =
  /^(?:WIFI\w*|SSID\w*|\w*SSID|PASS|PASSWORD|PASSWD|PWD|PSK|\w*(?:PASSWORD|PASSWD|_PASS|PSK|TOKEN|API_?KEY|APIKEY|SECRET|CLIENT_?ID|BROKER|MQTT\w*|SERVER|HOSTNAME|USERNAME|AIO_\w+|TOPIC|TIMEZONE|TZ_OFFSET|LATITUDE|LONGITUDE|CITY|WEBHOOK\w*)\w*|BROKER|SERVER|HOST|USER|USERNAME|URL|TOPIC|CITY)$/i;
const SECRET_NAME = /pass|pwd|psk|secret|token|api_?key|apikey|(^|_)key($|_)|auth|credential|webhook/i;
const PLACEHOLDER = /^(\s*|your[\s_-].*|<.*>|\[.*\]|change.?me|x{3,}|\*{3,}|example.*|todo|none|null|ssid|password|my[-_ ]?(wifi|ssid|password|network).*|enter.*|insert.*|replace.*)$/i;

const CONFIG_FILE_HINT = /(^|\/)(config|settings|secrets|wifi|credentials|constants|env|arduino_secrets|secret|conf)\b[^/]*$/i;

function humanize(symbol: string): string {
  return symbol.replace(/[_\-.]+/g, ' ').replace(/\b(\w)(\w*)/g, (_m, a: string, b: string) => (b === b.toUpperCase() && b.length > 1 ? a + b : a.toUpperCase() + b.toLowerCase()));
}

export function detectConfigFields(files: readonly RepoFile[], lang: Lang = 'es'): DetectedConfig[] {
  const out: DetectedConfig[] = [];
  const seen = new Set<string>();
  const add = (symbol: string, value: string | undefined, file: string, line: number, style: DetectedConfig['style']): void => {
    const key = symbol.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!key || seen.has(key) || out.length >= 40) return;
    seen.add(key);
    const secret = SECRET_NAME.test(symbol);
    const placeholder = value === undefined || PLACEHOLDER.test(value);
    const numeric = value !== undefined && /^\d{1,5}$/.test(value) && /port/i.test(symbol);
    out.push({
      key,
      label: humanize(symbol),
      description: lang === 'en' ? `Defined in ${file}:${line}` : `Definido en ${file}:${line}`,
      secret,
      // Secrets never get a default (a committed password must not travel anywhere).
      ...(!secret && !placeholder && value !== undefined && value.length <= 200 ? { default: value } : {}),
      file,
      ...(numeric ? { pattern: '^\\d{1,5}$' } : {}),
      line,
      symbol,
      style,
    });
  };

  for (const f of files) {
    if (f.text === undefined || f.size > 128 * 1024) continue;
    const ext = extname(f.path);
    const depth = f.path.split('/').length - 1;
    if (depth > 3) continue;
    const lines = f.text.split(/\r?\n/);
    if (ext === 'py') {
      lines.forEach((raw, i) => {
        if (/^\s*#/.test(raw)) return;
        const assign = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:(["'])(.*?)\2|(\d{1,6}))\s*(?:#.*)?$/.exec(raw);
        if (assign && CONFIG_NAME.test(assign[1]!) && (!/^[a-z]/.test(assign[1]!) || CONFIG_FILE_HINT.test(f.path) || /^(ssid|password|token|broker)$/i.test(assign[1]!))) {
          add(assign[1]!, assign[3] ?? assign[4], f.path, i + 1, 'python');
          return;
        }
        for (const m of raw.matchAll(/["']([A-Za-z_][A-Za-z0-9_]*)["']\s*:\s*(["'])(.*?)\2/g)) {
          if (CONFIG_FILE_HINT.test(f.path) && CONFIG_NAME.test(m[1]!)) add(m[1]!, m[3], f.path, i + 1, 'dict');
        }
      });
    } else if (ext === 'json' && CONFIG_FILE_HINT.test(f.path)) {
      lines.forEach((raw, i) => {
        const m = /^\s*"([A-Za-z_][A-Za-z0-9_]*)"\s*:\s*(?:"(.*?)"|(\d{1,6}))\s*,?\s*$/.exec(raw);
        if (m && CONFIG_NAME.test(m[1]!)) add(m[1]!, m[2] ?? m[3], f.path, i + 1, 'json');
      });
    } else if (ext === 'toml') {
      lines.forEach((raw, i) => {
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"(.*?)"|(\d{1,6}))\s*(?:#.*)?$/.exec(raw);
        if (m && (CONFIG_NAME.test(m[1]!) || /^CIRCUITPY_/i.test(m[1]!))) add(m[1]!.replace(/^CIRCUITPY_/i, ''), m[2] ?? m[3], f.path, i + 1, 'toml');
      });
    } else if (['h', 'hpp', 'ino', 'cpp', 'c'].includes(ext)) {
      lines.forEach((raw, i) => {
        if (/^\s*\/\//.test(raw)) return;
        const def = /^\s*#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:"([^"]*)"|(\d{1,6}))(?=\s|$)/.exec(raw);
        if (def && CONFIG_NAME.test(def[1]!)) {
          add(def[1]!, def[2] ?? def[3], f.path, i + 1, 'define');
          return;
        }
        const c = /^\s*(?:(?:static|const|constexpr|volatile)\s+)*(?:char\s*\*?|String|std::string)\s*(?:const\s*)?\*?\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[\s*\d*\s*\])?\s*(?:PROGMEM\s*)?=\s*"([^"]*)"\s*;/.exec(raw);
        if (c && CONFIG_NAME.test(c[1]!)) add(c[1]!, c[2], f.path, i + 1, 'c-const');
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Pins
// ---------------------------------------------------------------------------------------------

const MAX_GPIO = 54;
const PIN_NAME = /pin|gpio|led|button|btn|sda|scl|sck|sclk|mosi|miso|^cs$|_cs$|^ss$|_ss$|^tx|^rx|_tx$|_rx$|relay|buzzer|sensor|dht|trig|echo|servo|motor|pwm|adc|irq|int$|_int$|rst|reset|^dc$|backlight|^bl$|touch|dio|busy/i;

function stripComment(raw: string, py: boolean): string {
  if (py) {
    const i = raw.indexOf('#');
    return i >= 0 && !/["'][^"']*#[^"']*["']/.test(raw) ? raw.slice(0, i) : raw;
  }
  raw = raw.replace(/\/\*.*?\*\//g, ' ');
  const i = raw.indexOf('//');
  return i >= 0 && !/https?:\/\//.test(raw) ? raw.slice(0, i) : raw;
}

export function detectPinUses(files: readonly RepoFile[]): PinUse[] {
  const out: PinUse[] = [];
  const seen = new Set<string>();
  const push = (file: string, line: number, gpio: string | undefined, purpose?: string): void => {
    if (gpio === undefined || out.length >= 400) return;
    const n = Number(gpio);
    if (!Number.isInteger(n) || n < 0 || n > MAX_GPIO) return;
    const key = `${file}:${line}:${n}:${purpose ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ file, line, gpio: n, ...(purpose ? { purpose: purpose.toLowerCase() } : {}) });
  };

  for (const f of files) {
    if (f.text === undefined || f.size > 128 * 1024) continue;
    const ext = extname(f.path);
    const py = ext === 'py';
    const c = ['ino', 'h', 'hpp', 'cpp', 'c', 'cc'].includes(ext);
    if (!py && !c) continue;
    let inBlock = false;
    f.text.split(/\r?\n/).forEach((rawLine, i) => {
      const lineNo = i + 1;
      if (c) {
        if (inBlock) {
          if (rawLine.includes('*/')) inBlock = false;
          return;
        }
        if (/^\s*\/\*/.test(rawLine) && !rawLine.includes('*/')) {
          inBlock = true;
          return;
        }
      }
      const line = stripComment(rawLine, py);
      if (!line.trim()) return;
      if (py) {
        for (const m of line.matchAll(/(?:(\w+)\s*=\s*)?(?:machine\.)?\bPin\(\s*(\d{1,2})\b([^)]*)\)/g)) {
          const mode = /Pin\.(OUT|IN|OPEN_DRAIN|ALT)\b/.exec(m[3] ?? '')?.[1];
          push(f.path, lineNo, m[2], m[1] ?? mode);
        }
        const asg = /^\s*([A-Za-z_]\w*)\s*=\s*(\d{1,2})\s*$/.exec(line);
        if (asg && /pin|gpio|^(led|btn|button|sda|scl|sck|mosi|miso|cs|tx|rx|relay|buzzer)$/i.test(asg[1]!) && PIN_NAME.test(asg[1]!)) push(f.path, lineNo, asg[2], asg[1]);
        for (const m of line.matchAll(/\bboard\.IO(\d{1,2})\b/g)) push(f.path, lineNo, m[1], 'board.IO');
        for (const m of line.matchAll(/\bmicrocontroller\.pin\.GPIO(\d{1,2})\b/g)) push(f.path, lineNo, m[1], 'gpio');
        for (const m of line.matchAll(/\b(scl|sda|sck|mosi|miso|tx|rx|cs)\s*=\s*(\d{1,2})\b/g)) push(f.path, lineNo, m[2], m[1]);
        return;
      }
      const def = /^\s*#\s*define\s+([A-Za-z_]\w*)\s+\(?\s*(?:GPIO_NUM_)?(\d{1,2})\s*\)?\s*$/.exec(line);
      if (def && PIN_NAME.test(def[1]!)) push(f.path, lineNo, def[2], def[1]);
      const cst = /^\s*(?:(?:static|const|constexpr|volatile)\s+)*(?:int|uint8_t|int8_t|byte|gpio_num_t|unsigned\s+int|uint16_t)\s+([A-Za-z_]\w*)\s*=\s*(?:GPIO_NUM_)?(\d{1,2})\s*;/.exec(line);
      if (cst && PIN_NAME.test(cst[1]!)) push(f.path, lineNo, cst[2], cst[1]);
      for (const m of line.matchAll(/\bGPIO_NUM_(\d{1,2})\b/g)) push(f.path, lineNo, m[1], 'gpio');
      for (const m of line.matchAll(/\b(pinMode|digitalWrite|digitalRead|analogRead|analogWrite|ledcAttachPin|ledcAttach|touchRead|dacWrite)\s*\(\s*(\d{1,2})\s*(?:,\s*(INPUT_PULLUP|INPUT_PULLDOWN|INPUT|OUTPUT_OPEN_DRAIN|OUTPUT))?/g)) {
        push(f.path, lineNo, m[2], (m[3] ?? m[1])!);
      }
      const wire = /\bWire\d?\.begin\(\s*(\d{1,2})\s*,\s*(\d{1,2})/.exec(line);
      if (wire) {
        push(f.path, lineNo, wire[1], 'sda');
        push(f.path, lineNo, wire[2], 'scl');
      }
      const spi = /\bSPI\d?\.begin\(\s*(\d{1,2})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})(?:\s*,\s*(\d{1,2}))?/.exec(line);
      if (spi) {
        push(f.path, lineNo, spi[1], 'sck');
        push(f.path, lineNo, spi[2], 'miso');
        push(f.path, lineNo, spi[3], 'mosi');
        push(f.path, lineNo, spi[4], 'cs');
      }
      const ser = /\bSerial[12]\.begin\([^;]*?,\s*[A-Z_0-9]+\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})\s*\)/.exec(line);
      if (ser) {
        push(f.path, lineNo, ser[1], 'rx');
        push(f.path, lineNo, ser[2], 'tx');
      }
    });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}
