/**
 * Demo mode of the Classroom: believable (but fake) firmware bytes so simulated boards can be "flashed" end to end
 * without any network or hardware. The images are valid ESP images (header, chip id, segments, partition table), so
 * the normal validation runs on them; they contain only a repeating byte pattern and are NEVER sent to real boards:
 * the Classroom only uses them when every board is simulated (`SimulatedDriver`).
 */
import { chipByName } from '../chips';
import { SOURCES } from '../catalog';
import { RECIPE_SCHEMA, type Recipe } from './recipe';

function makeImage(chipId: number | undefined, segments: readonly number[], digest: boolean): Uint8Array {
  const header = new Uint8Array(24);
  header[0] = 0xe9;
  header[1] = segments.length;
  header[2] = 2;
  header[3] = 0x20;
  header[5] = 0x10;
  header[6] = 0x08;
  header[7] = 0x40;
  if (chipId !== undefined) {
    header[12] = chipId & 0xff;
    header[13] = (chipId >> 8) & 0xff;
  }
  header[23] = digest ? 1 : 0;
  let pos = 24;
  for (const len of segments) pos += 8 + len;
  let end = Math.ceil((pos + 1) / 16) * 16;
  if (digest) end += 32;
  const out = new Uint8Array(end);
  out.set(header, 0);
  const view = new DataView(out.buffer);
  let cursor = 24;
  for (const len of segments) {
    view.setUint32(cursor, 0x3ffb0000, true);
    view.setUint32(cursor + 4, len, true);
    cursor += 8;
    for (let i = 0; i < len; i++) out[cursor + i] = (i * 7 + 3) & 0xff;
    cursor += len;
  }
  return out;
}

/** Bytes of the app part of the demo image (about 700 KB so the progress bar is visible for a few seconds). */
export const DEMO_APP_BYTES = 700 * 1024;

/** A merged flash image (bootloader + partition table + app) for `chip`, padded as a real merged image is. */
export function demoMergedImage(chip: string): Uint8Array {
  const info = chipByName(chip);
  const boot = info?.bootloaderOffset ?? 0;
  const bootImage = makeImage(info?.imageChipId, [128], true);
  const app = makeImage(info?.imageChipId, [DEMO_APP_BYTES], false);
  const out = new Uint8Array(0x10000 + app.length).fill(0xff);
  out.set(bootImage, boot);
  out[0x8000] = 0xaa;
  out[0x8001] = 0x50;
  out.set(app, 0x10000);
  return out;
}

/** Small text files for the demo recipe's MicroPython uploads. */
export function demoFileBytes(devicePath: string): Uint8Array {
  return new TextEncoder().encode(`# demo file ${devicePath}\nprint('hello from FlashNode demo')\n`);
}

/** The recipe the demo button loads: a bundled-catalog image, the board test on, no Wi-Fi. */
export function demoRecipe(chip: string): Recipe {
  const source = SOURCES.find((s) => s.chip === chip) ?? SOURCES[0];
  return {
    schema: RECIPE_SCHEMA,
    name: 'Demo',
    author: 'FlashNode',
    firmware: { catalog: source?.id ?? 'esp32s3-micropython-1.24.0' },
    test: { enabled: true },
  };
}
