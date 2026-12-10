/** Helpers to build synthetic ESP images for tests (not shipped: only imported by *.test.ts). */
export interface ImageOptions {
  segments?: number[];
  digest?: boolean;
  flashMode?: number;
  segmentCount?: number;
}

export function makeImage(chipId: number, opts: ImageOptions = {}): Uint8Array {
  const segs = opts.segments ?? [64, 32];
  const header = new Uint8Array(24);
  header[0] = 0xe9;
  header[1] = opts.segmentCount ?? segs.length;
  header[2] = opts.flashMode ?? 2;
  header[3] = 0x20;
  header[4] = 0x00;
  header[5] = 0x10;
  header[6] = 0x08;
  header[7] = 0x40;
  header[12] = chipId & 0xff;
  header[13] = (chipId >> 8) & 0xff;
  header[23] = opts.digest ? 1 : 0;

  let pos = 24;
  for (const len of segs) pos += 8 + len;
  let end = Math.ceil((pos + 1) / 16) * 16;
  if (opts.digest) end += 32;

  const out = new Uint8Array(end);
  out.set(header, 0);
  let cursor = 24;
  for (const len of segs) {
    new DataView(out.buffer).setUint32(cursor, 0x3ffb0000, true);
    new DataView(out.buffer).setUint32(cursor + 4, len, true);
    cursor += 8;
    for (let i = 0; i < len; i++) out[cursor + i] = (i * 7 + 3) & 0xff;
    cursor += len;
  }
  return out;
}

/** A full flash image: blank (0xFF) up to the bootloader, bootloader, partition table at 0x8000, app at 0x10000. */
export function makeMerged(chipId: number, bootOffset: number): Uint8Array {
  const boot = makeImage(chipId, { segments: [128], digest: true });
  const app = makeImage(chipId, { segments: [256, 64] });
  const out = new Uint8Array(0x10000 + app.length).fill(0xff);
  out.set(boot, bootOffset);
  out[0x8000] = 0xaa;
  out[0x8001] = 0x50;
  out.set(app, 0x10000);
  return out;
}
