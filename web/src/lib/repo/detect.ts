/** Deterministic project-type detection (no AI): snapshot -> Detection with human-readable evidence. */
import type { Detection, ProjectKind, RepoFile, RepoSnapshot } from '../contracts';
import { parseFlasherArgs } from '../flasherArgs';
import type { Lang } from './errors';
import { looksLikeManifest } from './manifest';
import { parsePlatformio, type PioConfig } from './platformio';
import { basename, extname } from './snapshot';

export interface DetectionDetail extends Detection {
  readonly pio?: PioConfig;
  readonly pioPath?: string;
  readonly manifestPaths: readonly string[];
  readonly flasherArgsPaths: readonly string[];
  /** Folder (no trailing slash, '' = root) holding the main.py/boot.py/code.py project. */
  readonly pythonRoot?: string;
  readonly sketchFiles: readonly string[];
  readonly releaseBinAssets: number;
  /** `extra_scripts` found in platformio.ini (runs arbitrary Python when compiling). */
  readonly extraScripts: readonly string[];
}

export const L = (lang: Lang, es: string, en: string): string => (lang === 'en' ? en : es);

const depth = (p: string): number => p.split('/').length - 1;
const dirOf = (p: string): string => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

function shallowest(files: readonly RepoFile[], pred: (f: RepoFile) => boolean, maxDepth = 3): RepoFile[] {
  return files.filter((f) => depth(f.path) <= maxDepth && pred(f)).sort((a, b) => depth(a.path) - depth(b.path) || a.path.localeCompare(b.path));
}

const MPY_IMPORT = /^\s*(?:import|from)\s+(machine|network|utime|uasyncio|ujson|uos|ubinascii|usocket|urequests|micropython|esp32|esp|neopixel|dht|onewire|ds18x20|bluetooth|umqtt|ntptime|webrepl)\b/m;
const CPY_IMPORT = /^\s*(?:import|from)\s+(board|digitalio|busio|analogio|neopixel|displayio|adafruit_\w+|microcontroller|supervisor|wifi|socketpool|alarm|rotaryio|pwmio|keypad|usb_hid)\b/m;

export function detectProject(snapshot: RepoSnapshot, opts: { lang?: Lang } = {}): DetectionDetail {
  const lang = opts.lang ?? 'es';
  const files = snapshot.files;
  const evidence: string[] = [];
  const kinds = new Set<ProjectKind>();
  const entryFiles: string[] = [];

  // ---- ESP Web Tools manifest / flasher_args --------------------------------------------------
  const manifestFiles = shallowest(files, (f) => basename(f.path).toLowerCase() === 'manifest.json' && f.text !== undefined && looksLikeManifest(f.text), 4);
  if (manifestFiles.length) {
    kinds.add('esp-web-tools-manifest');
    evidence.push(L(lang, `Manifiesto de ESP Web Tools: ${manifestFiles[0]!.path}`, `ESP Web Tools manifest: ${manifestFiles[0]!.path}`));
    entryFiles.push(...manifestFiles.map((f) => f.path));
  }
  const flasherFiles = shallowest(
    files,
    (f) => basename(f.path).toLowerCase() === 'flasher_args.json' && (f.text === undefined || parseFlasherArgs(f.text).ok),
    4,
  );
  if (flasherFiles.length) {
    kinds.add('flasher-args');
    evidence.push(L(lang, `flasher_args.json (carpeta de build): ${flasherFiles[0]!.path}`, `flasher_args.json (build folder): ${flasherFiles[0]!.path}`));
    entryFiles.push(...flasherFiles.map((f) => f.path));
  }

  // ---- PlatformIO ------------------------------------------------------------------------------
  let pio: PioConfig | undefined;
  let pioPath: string | undefined;
  const pioFile = shallowest(files, (f) => basename(f.path).toLowerCase() === 'platformio.ini', 2)[0];
  if (pioFile) {
    kinds.add('platformio');
    pioPath = pioFile.path;
    entryFiles.push(pioFile.path);
    if (pioFile.text !== undefined) {
      pio = parsePlatformio(pioFile.text);
      const envNames = pio.envs.map((e) => e.name);
      evidence.push(
        envNames.length
          ? L(lang, `platformio.ini con entornos: ${envNames.join(', ')}`, `platformio.ini with environments: ${envNames.join(', ')}`)
          : L(lang, 'platformio.ini sin entornos [env:...]', 'platformio.ini without [env:...] sections'),
      );
    } else {
      evidence.push(L(lang, 'platformio.ini (no se pudo leer)', 'platformio.ini (unreadable)'));
    }
  }

  // ---- ESP-IDF ---------------------------------------------------------------------------------
  const idfCandidates = shallowest(
    files,
    (f) => {
      const b = basename(f.path).toLowerCase();
      if (b !== 'cmakelists.txt' || f.text === undefined) return false;
      return /idf_component_register|tools\/cmake\/project\.cmake|\$ENV\{IDF_PATH\}/i.test(f.text);
    },
    3,
  );
  const hasSdkconfig = files.some((f) => depth(f.path) <= 2 && /^sdkconfig(\.defaults)?$/i.test(basename(f.path)));
  if (idfCandidates.length || (hasSdkconfig && files.some((f) => /(^|\/)main\/CMakeLists\.txt$/i.test(f.path)))) {
    kinds.add('esp-idf');
    const first = idfCandidates[0]?.path ?? 'sdkconfig';
    evidence.push(L(lang, `Proyecto ESP-IDF (${first})`, `ESP-IDF project (${first})`));
    entryFiles.push(first);
  }

  // ---- Arduino ---------------------------------------------------------------------------------
  const inos = files.filter((f) => extname(f.path) === 'ino' && depth(f.path) <= 3);
  const sketchFiles = inos.map((f) => f.path);
  if (inos.length) {
    kinds.add('arduino');
    const main = inos.find((f) => f.text !== undefined && /\bvoid\s+setup\s*\(/.test(f.text)) ?? inos[0]!;
    evidence.push(L(lang, `Sketch de Arduino: ${main.path}`, `Arduino sketch: ${main.path}`));
    entryFiles.push(main.path);
  }

  // ---- MicroPython / CircuitPython -------------------------------------------------------------
  const rootMarkers = shallowest(files, (f) => /^(main|boot|code)\.py$/i.test(basename(f.path)), 2);
  let pythonRoot: string | undefined;
  if (rootMarkers.length) {
    const dir = dirOf(rootMarkers[0]!.path);
    const here = files.filter((f) => dirOf(f.path) === dir);
    const pyHere = here.filter((f) => extname(f.path) === 'py' && f.text !== undefined);
    const cpy = pyHere.some((f) => CPY_IMPORT.test(f.text!)) || here.some((f) => /^(settings\.toml)$/i.test(basename(f.path))) || here.some((f) => basename(f.path).toLowerCase() === 'code.py');
    const mpy = pyHere.some((f) => MPY_IMPORT.test(f.text!)) || here.some((f) => basename(f.path).toLowerCase() === 'boot.py');
    const hasLib = files.some((f) => f.path.startsWith(dir ? dir + '/lib/' : 'lib/'));
    const hasBuild = kinds.has('platformio') || kinds.has('esp-idf');
    if (cpy && !pyHere.some((f) => /^\s*(?:import|from)\s+machine\b/m.test(f.text!))) {
      kinds.add('circuitpython');
      pythonRoot = dir;
      evidence.push(L(lang, `CircuitPython: ${rootMarkers[0]!.path} usa board/digitalio`, `CircuitPython: ${rootMarkers[0]!.path} uses board/digitalio`));
      entryFiles.push(rootMarkers[0]!.path);
    } else if ((mpy || (hasLib && !cpy)) && !(hasBuild && !here.some((f) => basename(f.path).toLowerCase() === 'boot.py'))) {
      kinds.add('micropython');
      pythonRoot = dir;
      const why: string[] = [];
      if (pyHere.some((f) => /^\s*(?:import|from)\s+machine\b/m.test(f.text!))) why.push('import machine');
      else if (mpy) why.push(L(lang, 'módulos de MicroPython', 'MicroPython modules'));
      if (here.some((f) => basename(f.path).toLowerCase() === 'boot.py')) why.push('boot.py');
      if (hasLib) why.push('lib/');
      evidence.push(L(lang, `MicroPython: ${rootMarkers[0]!.path}${why.length ? ' (' + why.join(', ') + ')' : ''}`, `MicroPython: ${rootMarkers[0]!.path}${why.length ? ' (' + why.join(', ') + ')' : ''}`));
      entryFiles.push(...rootMarkers.filter((f) => dirOf(f.path) === dir).map((f) => f.path));
    }
  }

  // ---- Release binaries -----------------------------------------------------------------------
  let releaseBinAssets = 0;
  for (const r of snapshot.releases ?? []) releaseBinAssets += r.assets.filter((a) => /\.bin$/i.test(a.name)).length;
  if (releaseBinAssets > 0) {
    kinds.add('release-binaries');
    const latest = snapshot.releases!.find((r) => r.assets.some((a) => /\.bin$/i.test(a.name)))!;
    evidence.push(L(lang, `Release ${latest.tag} con ${releaseBinAssets} archivo(s) .bin`, `Release ${latest.tag} with ${releaseBinAssets} .bin file(s)`));
  }

  // Standalone .bin files at the top of the project (a folder with a firmware image and nothing else).
  const looseBins = files.filter((f) => /\.bin$/i.test(f.path) && depth(f.path) <= 1);
  if (!kinds.size && looseBins.length) {
    kinds.add('release-binaries');
    evidence.push(L(lang, `${looseBins.length} archivo(s) .bin en el proyecto`, `${looseBins.length} .bin file(s) in the project`));
  }

  const order: ProjectKind[] = ['esp-web-tools-manifest', 'flasher-args', 'platformio', 'esp-idf', 'micropython', 'circuitpython', 'arduino', 'release-binaries'];
  const kindList = order.filter((k) => kinds.has(k));
  const primary: ProjectKind = kindList[0] ?? 'unknown';
  if (primary === 'unknown') evidence.push(L(lang, 'No se reconoció ningún tipo de proyecto de ESP32', 'No known ESP32 project type was recognised'));
  if (snapshot.truncated) evidence.push(L(lang, 'La lista de archivos está incompleta (repositorio muy grande)', 'The file list is incomplete (very large repository)'));

  const extraScripts = pio?.extraScripts ?? [];
  const needsCompile = primary === 'platformio' || primary === 'esp-idf' || primary === 'arduino';
  return {
    primary,
    kinds: kindList.length ? kindList : ['unknown'],
    evidence,
    entryFiles: [...new Set(entryFiles)],
    ...(pio ? { platformioEnvs: pio.envs.map((e) => e.name) } : {}),
    needsCompile,
    ...(pio ? { pio } : {}),
    ...(pioPath ? { pioPath } : {}),
    manifestPaths: manifestFiles.map((f) => f.path),
    flasherArgsPaths: flasherFiles.map((f) => f.path),
    ...(pythonRoot !== undefined ? { pythonRoot } : {}),
    sketchFiles,
    releaseBinAssets,
    extraScripts,
  };
}
