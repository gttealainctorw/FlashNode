import { describe, expect, it } from 'vitest';
import { RawChannelImpl } from './rawChannel';

const make = (signal = new AbortController().signal) => {
  const written: Uint8Array[] = [];
  const ch = new RawChannelImpl({ baud: 115200, signal, write: async (d) => void written.push(d) });
  return { ch, written };
};

describe('RawChannelImpl', () => {
  it('returns queued data first, then waits, then null on timeout', async () => {
    const { ch } = make();
    expect(await ch.read(5)).toBeNull(); // starts buffering
    ch.push(new Uint8Array([1]));
    ch.push(new Uint8Array([2]));
    expect(await ch.read(5)).toEqual(new Uint8Array([1]));
    expect(await ch.read(5)).toEqual(new Uint8Array([2]));
    const pending = ch.read(500);
    ch.push(new Uint8Array([3]));
    expect(await pending).toEqual(new Uint8Array([3]));
  });
  it('does not buffer for push-only consumers', async () => {
    const { ch } = make();
    const seen: number[] = [];
    ch.onData((c) => seen.push(...c));
    ch.push(new Uint8Array([7, 8]));
    expect(seen).toEqual([7, 8]);
    expect(await ch.read(5)).toBeNull();
  });
  it('encodes strings on write and rejects after close', async () => {
    const { ch, written } = make();
    await ch.write('hi');
    expect([...written[0]!]).toEqual([104, 105]);
    ch.close(true);
    await expect(ch.write('x')).rejects.toThrow();
    expect(await ch.closed).toEqual({ lost: true });
    expect(await ch.read(5)).toBeNull();
  });
  it('caps the queue', async () => {
    const { ch } = make();
    await ch.read(1);
    for (let i = 0; i < 10; i++) ch.push(new Uint8Array(100 * 1024));
    let total = 0;
    for (;;) {
      const c = await ch.read(1);
      if (!c) break;
      total += c.length;
    }
    expect(total).toBeLessThanOrEqual(256 * 1024 + 100 * 1024);
  });
});
