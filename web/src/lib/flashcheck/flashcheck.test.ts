import type { ESPLoader } from 'esptool-js';
import { describe, expect, it } from 'vitest';
import { FlashCheckError, isSupportedClaim, mirrorSizes, runDeepFlashTest, SECTOR, type FlashIO } from './deep';
import { createEsptoolFlashIO, quickFlashCheck, type EsptoolLike } from './esptool';
import { assessJedec, formatJedec, parseJedec } from './jedec';

const MB = 1024 * 1024;

/** Fast byte equality for multi-MB buffers (vitest's deep equal is slow on them). */
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;

/** Deterministic PRNG (mulberry32). */
function prng(seed: number): (n: number) => Uint8Array {
  let s = seed >>> 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      out[i] = ((t ^ (t >>> 14)) >>> 0) & 0xff;
    }
    return out;
  };
}

/** NOR flash emulation: erase sets 0xFF, program can only clear bits, addresses wrap at the real size. */
class FakeFlash implements FlashIO {
  readonly mem: Uint8Array;
  readonly log: string[] = [];
  failReadAt: number | undefined;
  failWriteCount = 0;
  flaky: ((n: number) => Uint8Array) | undefined;
  stuckReads = false;

  constructor(readonly realBytes: number, seed = 1) {
    this.mem = new Uint8Array(realBytes);
    for (let i = 0; i < realBytes; i++) this.mem[i] = (Math.imul(i + seed, 2654435761) >>> 24) & 0xff;
  }

  private phys(addr: number): number {
    return addr % this.realBytes;
  }

  async read(addr: number, length: number): Promise<Uint8Array> {
    this.log.push(`read ${addr}`);
    if (this.failReadAt === addr) throw new Error('read error');
    if (this.stuckReads) return new Uint8Array(length).fill(0xff);
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = this.mem[this.phys(addr + i)] as number;
    if (this.flaky) {
      const noise = this.flaky(length);
      for (let i = 0; i < length; i += 97) out[i] = (out[i] as number) ^ ((noise[i] as number) | 1);
    }
    return out;
  }

  async eraseSector(addr: number): Promise<void> {
    this.log.push(`erase ${addr}`);
    if (addr % SECTOR !== 0) throw new Error('unaligned erase');
    for (let i = 0; i < SECTOR; i++) this.mem[this.phys(addr + i)] = 0xff;
  }

  async write(addr: number, data: Uint8Array): Promise<void> {
    this.log.push(`write ${addr}`);
    if (this.failWriteCount > 0) {
      this.failWriteCount--;
      throw new Error('write error');
    }
    for (let i = 0; i < data.length; i++) {
      const p = this.phys(addr + i);
      this.mem[p] = (this.mem[p] as number) & (data[i] as number);
    }
  }
}

describe('JEDEC parsing', () => {
  it('splits the 24-bit value returned by readFlashId', () => {
    const j = parseJedec(0x164040 | 0x0 | 0xef); // 0x1640EF: Winbond, type 0x40, 4 MB
    expect(j.manufacturerId).toBe(0xef);
    expect(j.manufacturer).toBe('Winbond');
    expect(j.manufacturerUncertain).toBe(false);
    expect(j.memoryType).toBe(0x40);
    expect(j.capacityId).toBe(0x16);
    expect(j.capacityBytes).toBe(4 * MB);
    expect(formatJedec(j)).toBe('EF 40 16');
  });

  it('names the common vendors and flags the unconfirmed ones', () => {
    const ids: Array<[number, string, boolean]> = [
      [0xef, 'Winbond', false],
      [0xc8, 'GigaDevice', false],
      [0xc2, 'Macronix', false],
      [0x1c, 'EON', false],
      [0xa1, 'Fudan Micro', false],
      [0x20, 'XMC (or Micron/ST)', true],
      [0x68, 'Boya', true],
      [0x5e, 'Zbit', true],
      [0x85, 'Puya', true],
      [0x0b, 'XTX', true],
    ];
    for (const [id, name, uncertain] of ids) {
      const j = parseJedec((0x17 << 16) | (0x40 << 8) | id);
      expect(j.manufacturer).toBe(name);
      expect(j.manufacturerUncertain).toBe(uncertain);
      expect(j.capacityBytes).toBe(8 * MB);
    }
  });

  it('maps both capacity encodings used by esptool', () => {
    expect(parseJedec(0x180000 | 0x4000 | 0xc8).capacityBytes).toBe(16 * MB);
    expect(parseJedec(0x380000 | 0x6000 | 0xc8).capacityBytes).toBe(16 * MB);
    expect(parseJedec(0x340000 | 0x6000 | 0xc8).capacityBytes).toBe(1 * MB);
    expect(parseJedec(0x990000 | 0x4000 | 0xc8).capacityBytes).toBeUndefined();
  });

  it('detects a chip that does not answer', () => {
    expect(parseJedec(0).noResponse).toBe(true);
    expect(parseJedec(0xffffff).noResponse).toBe(true);
    expect(assessJedec(parseJedec(0), 4 * MB).verdict).toBe('no-response');
  });

  it('compares the advertised capacity with the claimed size', () => {
    const winbond4 = parseJedec(0x164000 | 0xef);
    expect(assessJedec(winbond4, 4 * MB)).toMatchObject({ verdict: 'consistent', recommendDeepTest: false });
    expect(assessJedec(winbond4, 16 * MB)).toMatchObject({ verdict: 'smaller', recommendDeepTest: true });
    expect(assessJedec(winbond4, 2 * MB)).toMatchObject({ verdict: 'larger', recommendDeepTest: false });
    expect(assessJedec(parseJedec(0x994000 | 0xef), 4 * MB).verdict).toBe('unknown');
  });

  it('flags unknown manufacturers and bogus memory types', () => {
    const odd = assessJedec(parseJedec(0x160000 | 0x00 | 0x77), 4 * MB);
    expect(odd.flags).toEqual(['unknown-manufacturer', 'unusual-memory-type']);
    expect(odd.recommendDeepTest).toBe(true);
    expect(assessJedec(parseJedec(0x164000 | 0x68), 4 * MB).flags).toEqual(['uncertain-manufacturer']);
  });

  it('quickFlashCheck reads the id from the loader', async () => {
    const r = await quickFlashCheck({ readFlashId: async () => 0x174085 }, 8 * MB);
    expect(r.jedec.manufacturer).toBe('Puya');
    expect(r.verdict).toBe('consistent');
  });
});

describe('deep flash test planner', () => {
  it('mirror sizes go from half down to 1 MiB', () => {
    expect(mirrorSizes(16 * MB)).toEqual([8 * MB, 4 * MB, 2 * MB, 1 * MB]);
    expect(mirrorSizes(4 * MB)).toEqual([2 * MB, 1 * MB]);
    expect(mirrorSizes(1 * MB)).toEqual([]);
    expect(isSupportedClaim(4 * MB)).toBe(true);
    expect(isSupportedClaim(3 * MB)).toBe(false);
    expect(isSupportedClaim(32 * MB)).toBe(false);
  });

  it('a genuine chip is reported genuine and left byte-identical', async () => {
    const flash = new FakeFlash(16 * MB, 7);
    const before = flash.mem.slice();
    const r = await runDeepFlashTest({ io: flash, claimedBytes: 16 * MB, random: prng(99) });
    expect(r).toMatchObject({ verdict: 'genuine', restored: true, hits: [], realBytes: undefined, testedAddress: 16 * MB - SECTOR });
    expect(r.mirrorsChecked).toEqual([8 * MB, 4 * MB, 2 * MB, 1 * MB]);
    expect(sameBytes(flash.mem, before)).toBe(true);
  });

  it.each([
    [1 * MB, 4 * MB, [2 * MB, 1 * MB], true],
    [2 * MB, 4 * MB, [2 * MB], false],
    [4 * MB, 16 * MB, [8 * MB, 4 * MB], false],
    [8 * MB, 16 * MB, [8 * MB], false],
  ])('detects a %i byte die sold as %i bytes and restores it', async (real, claimed, hits, atMost) => {
    const flash = new FakeFlash(real, 3);
    const before = flash.mem.slice();
    const r = await runDeepFlashTest({ io: flash, claimedBytes: claimed, random: prng(5) });
    expect(r.verdict).toBe('smaller');
    expect(r.realBytes).toBe(real);
    expect(r.hits).toEqual(hits);
    expect(r.atMost).toBe(atMost);
    expect(r.restored).toBe(true);
    expect(sameBytes(flash.mem, before)).toBe(true);
  });

  it('reports a dead/stuck chip as unreliable without touching anything it cannot restore', async () => {
    const flash = new FakeFlash(4 * MB);
    flash.stuckReads = true;
    const r = await runDeepFlashTest({ io: flash, claimedBytes: 4 * MB, random: prng(1) });
    expect(r.verdict).toBe('unreliable');
    expect(r.reason).toBe('readback-mismatch');
  });

  it('reports a flaky chip as unreliable and never writes if the backup is unstable', async () => {
    const flash = new FakeFlash(4 * MB);
    flash.flaky = prng(42);
    const r = await runDeepFlashTest({ io: flash, claimedBytes: 4 * MB, random: prng(1) });
    expect(r).toMatchObject({ verdict: 'unreliable', reason: 'backup-unstable', restored: true });
    expect(flash.log.some((l) => l.startsWith('write') || l.startsWith('erase'))).toBe(false);
  });

  it('restores the sector and rethrows when a mirror read fails', async () => {
    const flash = new FakeFlash(4 * MB, 11);
    const before = flash.mem.slice();
    flash.failReadAt = 2 * MB - SECTOR;
    const err = await runDeepFlashTest({ io: flash, claimedBytes: 4 * MB, random: prng(2) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FlashCheckError);
    expect((err as FlashCheckError).code).toBe('io-failed');
    expect((err as FlashCheckError).restored).toBe(true);
    expect(sameBytes(flash.mem, before)).toBe(true);
  });

  it('reports restored=false when the restore itself cannot be completed', async () => {
    const flash = new FakeFlash(4 * MB, 11);
    const realWrite = flash.write.bind(flash);
    let writes = 0;
    flash.write = async (addr, data) => {
      if (++writes > 1) throw new Error('chip died');
      return realWrite(addr, data);
    };
    flash.failReadAt = 2 * MB - SECTOR;
    const err = (await runDeepFlashTest({ io: flash, claimedBytes: 4 * MB, random: prng(2) }).catch((e: unknown) => e)) as FlashCheckError;
    expect(err.code).toBe('io-failed');
    expect(err.restored).toBe(false);
  });

  it('cancellation still restores', async () => {
    const flash = new FakeFlash(4 * MB, 13);
    const before = flash.mem.slice();
    const ctl = new AbortController();
    const err = (await runDeepFlashTest({
      io: flash,
      claimedBytes: 4 * MB,
      random: prng(3),
      signal: ctl.signal,
      onStep: (s) => {
        if (s.step === 'check-mirror') ctl.abort();
      },
    }).catch((e: unknown) => e)) as FlashCheckError;
    expect(err.code).toBe('cancelled');
    expect(err.restored).toBe(true);
    expect(sameBytes(flash.mem, before)).toBe(true);
  });

  it('hands the backup to the caller before writing and reports steps', async () => {
    const flash = new FakeFlash(2 * MB, 21);
    const original = flash.mem.slice(2 * MB - SECTOR);
    const steps: string[] = [];
    let backedUp: Uint8Array | undefined;
    await runDeepFlashTest({
      io: flash,
      claimedBytes: 2 * MB,
      random: prng(8),
      onStep: (s) => steps.push(s.step),
      onBackup: (addr, data) => {
        expect(flash.log.some((l) => l.startsWith('write'))).toBe(false);
        expect(addr).toBe(2 * MB - SECTOR);
        backedUp = data;
      },
    });
    expect(backedUp).toEqual(original);
    expect(steps).toEqual(['backup', 'write-pattern', 'check-mirror', 'restore']);
  });

  it('refuses unsupported sizes before touching the chip', async () => {
    const flash = new FakeFlash(4 * MB);
    await expect(runDeepFlashTest({ io: flash, claimedBytes: 32 * MB })).rejects.toMatchObject({ code: 'unsupported-size' });
    expect(flash.log).toEqual([]);
  });
});

describe('esptool-js adapter', () => {
  // Compile-time check: the real loader is assignable to the adapter's structural type.
  const _typeCheck = (e: ESPLoader): EsptoolLike => e;
  void _typeCheck;

  function fakeLoader(real = 4 * MB, writeSize = 0x4000): { esp: EsptoolLike; mem: Uint8Array; calls: string[] } {
    const mem = new Uint8Array(real).fill(0xff);
    const calls: string[] = [];
    let cursor = 0;
    const esp: EsptoolLike = {
      IS_STUB: true,
      FLASH_WRITE_SIZE: writeSize,
      ERASE_WRITE_TIMEOUT_PER_MB: 40000,
      readFlashId: async () => 0x164000 | 0xef,
      timeoutPerMb: (s, size) => Math.max(3000, s * (size / MB)),
      readFlash: async (addr, size) => {
        calls.push(`read ${addr}`);
        return mem.slice(addr % real, (addr % real) + size);
      },
      flashBegin: async (size, offset) => {
        calls.push(`begin ${size}@${offset}`);
        cursor = offset;
        mem.fill(0xff, offset % real, (offset % real) + size);
        return Math.ceil(size / writeSize);
      },
      flashBlock: async (data, seq) => {
        calls.push(`block ${seq} len=${data.length}`);
        for (let i = 0; i < data.length; i++) {
          const p = (cursor + seq * writeSize + i) % real;
          mem[p] = (mem[p] as number) & (data[i] as number);
        }
      },
      flashFinish: async () => {
        calls.push('finish');
      },
    };
    return { esp, mem, calls };
  }

  it('erase = flashBegin(4096) + flashFinish, write pads the last block with 0xFF', async () => {
    const { esp, mem, calls } = fakeLoader();
    const io = createEsptoolFlashIO(esp);
    await io.eraseSector(0x2000);
    expect(calls).toEqual(['begin 4096@8192', 'finish']);
    calls.length = 0;
    const data = new Uint8Array(SECTOR).fill(0x5a);
    await io.write(0x2000, data);
    expect(calls).toEqual(['begin 4096@8192', 'block 0 len=16384', 'finish']);
    expect(mem.slice(0x2000, 0x2000 + SECTOR)).toEqual(data);
    expect((await io.read(0x2000, 4)).join()).toBe('90,90,90,90');
  });

  it('works end to end with the planner on a stub-like loader', async () => {
    const { esp, mem } = fakeLoader(4 * MB);
    mem.set(prng(1)(SECTOR), 4 * MB - SECTOR);
    const before = mem.slice();
    const r = await runDeepFlashTest({ io: createEsptoolFlashIO(esp), claimedBytes: 16 * MB, random: prng(2) });
    expect(r).toMatchObject({ verdict: 'smaller', realBytes: 4 * MB, restored: true });
    expect(sameBytes(mem, before)).toBe(true);
  });

  it('wraps loader failures', async () => {
    const { esp } = fakeLoader();
    esp.readFlash = async () => {
      throw new Error('Unsupported command in ROM');
    };
    await expect(createEsptoolFlashIO(esp).read(0, 16)).rejects.toMatchObject({ code: 'io-failed' });
  });
});
