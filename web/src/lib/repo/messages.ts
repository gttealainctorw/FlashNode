/** Spanish/English text for the structured notes produced by lib/repo (the UI may use its own i18n instead). */
import type { Lang, PlanNote } from './errors';

type P = Readonly<Record<string, string | number>>;
type Maker = (p: P) => readonly [es: string, en: string];

const MB = (n: unknown): string => (Number(n) / (1024 * 1024)).toFixed(1);

const TABLE: Readonly<Record<string, Maker>> = {
  pio_extra_scripts: (p) => [
    `platformio.ini ejecuta scripts de Python al compilar (extra_scripts: ${p['scripts']}). Revisa esos archivos antes de compilar este proyecto en tu equipo.`,
    `platformio.ini runs Python scripts when building (extra_scripts: ${p['scripts']}). Review those files before building this project on your computer.`,
  ],
  truncated: () => ['La lista de archivos está incompleta (repositorio muy grande); el análisis puede no ser exacto.', 'The file list is incomplete (very large repository); the analysis may be inexact.'],
  chip_required: () => ['Conecta la placa para saber qué archivo grabar.', 'Connect the board to know which file to flash.'],
  chip_unknown: (p) => [`No se reconoce el chip "${p['chip']}".`, `Unknown chip "${p['chip']}".`],
  env_picked: (p) => [`Entorno de PlatformIO elegido: ${p['env']}.`, `PlatformIO environment picked: ${p['env']}.`],
  env_not_for_chip: (p) => [`Ningún entorno de PlatformIO parece de un ${p['chip']}.`, `No PlatformIO environment seems to target an ${p['chip']}.`],
  release_app_only: () => [
    'Este archivo es solo la aplicación (OTA/update): necesita que la placa ya tenga bootloader y tabla de particiones. Si no arranca, usa un archivo "merged" o "factory".',
    'This file is the application only (OTA/update): the board must already have a bootloader and partition table. If it does not boot, use a "merged" or "factory" file.',
  ],
  release_role_unclear: () => ['El nombre del archivo no dice si es una imagen completa o solo la aplicación; se decidió por su contenido.', 'The file name does not say whether it is a full image or just the app; its content decided.'],
  release_prerelease: (p) => [`La versión ${p['tag']} es una pre-versión.`, `Release ${p['tag']} is a pre-release.`],
  release_no_chip_in_name: () => ['El nombre no indica el chip; se validará por el contenido antes de grabar.', 'The name does not mention the chip; the content is validated before flashing.'],
  release_no_match: (p) => [`Ningún archivo .bin de las releases parece servir para ${p['chip']}.`, `No release .bin file seems suitable for ${p['chip']}.`],
  release_component_set: () => ['Se usará el conjunto bootloader + particiones + aplicación de la misma release.', 'The bootloader + partitions + app set from the same release will be used.'],
  release_hash_missing: () => ['GitHub no publica la huella SHA-256 de este archivo; se calcula al descargarlo y se muestra antes de grabar.', 'GitHub does not publish a SHA-256 for this file; it is computed on download and shown before flashing.'],
  release_download_needed: () => ['No se pudo decidir la dirección sin descargar el archivo.', 'The offset could not be decided without downloading the file.'],
  manifest_part_missing: (p) => [`El manifiesto menciona ${p['path']} pero no está en el proyecto.`, `The manifest mentions ${p['path']} but it is not in the project.`],
  manifest_external_part: (p) => [`El manifiesto apunta a un archivo externo (${p['url']}).`, `The manifest points to an external file (${p['url']}).`],
  manifest_no_build: (p) => [`El manifiesto no incluye una versión para ${p['chip']}.`, `The manifest has no build for ${p['chip']}.`],
  manifest_invalid: () => ['El manifiesto no es válido.', 'The manifest is not valid.'],
  flasher_missing_file: (p) => [`Falta ${p['path']} (dirección ${p['offset']}).`, `Missing ${p['path']} (offset ${p['offset']}).`],
  flasher_ambiguous_file: (p) => [`Hay varios archivos que podrían ser ${p['path']}.`, `Several files could be ${p['path']}.`],
  flasher_rejected: (p) => [`Se ignoró una entrada no válida de flasher_args.json (${p['key']}).`, `Ignored an invalid flasher_args.json entry (${p['key']}).`],
  requires_runtime: (p) => [
    `La placa necesita ${p['runtime'] === 'circuitpython' ? 'CircuitPython' : 'MicroPython'} antes de subir estos archivos.`,
    `The board needs ${p['runtime'] === 'circuitpython' ? 'CircuitPython' : 'MicroPython'} before these files are uploaded.`,
  ],
  upload_over_budget: (p) => [`Hay más archivos de los que caben (máx. ${MB(p['max'])} MB); algunos no se subirán.`, `More files than fit (max ${MB(p['max'])} MB); some will not be uploaded.`],
  upload_big: (p) => [`El proyecto pesa ${MB(p['bytes'])} MB: puede no caber en placas con poca flash.`, `The project is ${MB(p['bytes'])} MB: it may not fit boards with little flash.`],
  library_no_entry: () => ['Es una librería, no una aplicación: no tiene main.py. Se copiará a /lib; elige un ejemplo como programa.', 'This is a library, not an app: it has no main.py. It is copied to /lib; pick an example as the program.'],
  secrets_found: (p) => [`Hay ${p['count']} valor(es) que tendrás que escribir (por ejemplo Wi-Fi o tokens). Las contraseñas nunca se envían a la IA.`, `There are ${p['count']} value(s) you must enter (for example Wi-Fi or tokens). Passwords are never sent to the AI.`],
  needs_compile: () => ['Este proyecto hay que compilarlo; el navegador no puede hacerlo.', 'This project must be compiled; the browser cannot do that.'],
  nothing_to_flash: () => ['No se encontró nada que se pueda grabar directamente.', 'Nothing that can be flashed directly was found.'],
};

export function describeNote(note: PlanNote, lang: Lang = 'es'): string {
  const maker = TABLE[note.code];
  if (!maker) return note.code;
  const [es, en] = maker(note.params ?? {});
  return lang === 'en' ? en : es;
}

export const note = (severity: PlanNote['severity'], code: string, params?: Record<string, string | number>): PlanNote => ({ severity, code, ...(params ? { params } : {}) });
