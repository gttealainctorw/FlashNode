import { describe, expect, it } from 'vitest';
import { concatBytes, crc32, fromBase64, toBase64, utf8 } from './bytes';
import { RemoteError } from './errors';
import { MicroPythonSimulator } from './simulator';
import { RawRepl } from './rawRepl';

describe('bytes helpers', () => {
  it('base64 matches Buffer for all tail lengths and random data', () => {
    for (let n = 0; n < 40; n++) {
      const d = new Uint8Array(n).map((_, i) => (i * 37 + n) & 0xff);
      expect(toBase64(d)).toBe(Buffer.from(d).toString('base64'));
      expect(fromBase64(toBase64(d))).toEqual(d);
    }
    expect(fromBase64('aGk=\r\n')).toEqual(utf8('hi'));
    expect(fromBase64('aGk')).toEqual(utf8('hi'));
    expect(() => fromBase64('a*b=')).toThrow(SyntaxError);
  });

  it('crc32 matches the standard check value and chains', () => {
    expect(crc32(utf8('123456789'))).toBe(0xcbf43926);
    expect(crc32(utf8('6789'), crc32(utf8('12345')))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('concatBytes', () => {
    expect(concatBytes([new Uint8Array([1]), new Uint8Array(0), new Uint8Array([2, 3])])).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe('MicroPythonSimulator', () => {
  it('failNext injects a traceback once, for a given program or any', async () => {
    const board = new MicroPythonSimulator({ tickMs: 1 });
    const repl = new RawRepl(board.createChannel(), { classicChunkDelayMs: 0, enterTimeoutMs: 300 });
    board.failNext('*', 'MemoryError', 'memory allocation failed, allocating 4096 bytes');
    const err = (await repl.exec("print('x')").catch((e: unknown) => e)) as RemoteError;
    expect(err.type).toBe('MemoryError');
    expect(err.remoteMessage).toContain('allocating 4096');
    expect((await repl.exec("print('x')")).stdout).toBe('x\r\n');
  });

  it('unknown generated programs raise NameError instead of hanging', async () => {
    const board = new MicroPythonSimulator({ tickMs: 1 });
    const repl = new RawRepl(board.createChannel(), { classicChunkDelayMs: 0, enterTimeoutMs: 300 });
    await expect(repl.exec('#fn:nothing\na=()\n')).rejects.toMatchObject({ type: 'NameError' });
  });

  it('is deterministic: the same session produces the same bytes', async () => {
    const run = async (): Promise<string> => {
      const board = new MicroPythonSimulator({ tickMs: 1, files: { '/a.txt': 'x' } });
      const ch = board.createChannel();
      const repl = new RawRepl(ch, { classicChunkDelayMs: 0, enterTimeoutMs: 300 });
      await repl.exec("print('a')");
      await repl.exec("raise ValueError('v')").catch(() => undefined);
      return ch.writtenText + '|' + board.history.join('|');
    };
    expect(await run()).toBe(await run());
  });

  it('asResponder answers like a device behind a driver (raw REPL handshake over callbacks)', () => {
    const board = new MicroPythonSimulator();
    const respond = board.asResponder();
    const out: string[] = [];
    const reply = (b: Uint8Array | string): void => void out.push(typeof b === 'string' ? b : new TextDecoder().decode(b));
    expect(respond(new Uint8Array([0x01]), reply)).toBe(true);
    expect(out.join('')).toContain('raw REPL; CTRL-B to exit');
    out.length = 0;
    respond(utf8("print('hi')"), reply);
    respond(new Uint8Array([0x04]), reply);
    expect(out.join('')).toBe('OKhi\r\n\x04\x04>');
  });

  it('filesystem helpers: sha256, seeded files, capacity', () => {
    const board = new MicroPythonSimulator({ files: { '/lib/x.py': 'abc' } });
    expect(board.sha256('/lib/x.py')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(board.dirs.has('/lib')).toBe(true);
    expect(board.readText('/nope')).toBeUndefined();
  });

  it('virtual timers: a fake scheduler drives while-True programs deterministically', async () => {
    const queue: Array<() => void> = [];
    const board = new MicroPythonSimulator({ schedule: (fn) => queue.push(fn), cancel: () => undefined });
    const out: string[] = [];
    board.attach((b) => out.push(new TextDecoder().decode(b)));
    board.boot();
    for (const b of [0x01]) board.receive(new Uint8Array([b]));
    board.receive(utf8("while True:\n    print('t')"));
    board.receive(new Uint8Array([0x04]));
    expect(board.isRunning).toBe(true);
    out.length = 0;
    queue.shift()?.();
    queue.shift()?.();
    expect(out.join('').split('\r\n').filter((l) => l === 't')).toHaveLength(2);
    board.receive(new Uint8Array([0x03]));
    expect(board.isRunning).toBe(false);
    expect(out.join('')).toContain('KeyboardInterrupt');
  });
});
