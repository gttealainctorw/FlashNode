import { describe, expect, it } from 'vitest';
import { NoReplError, RemoteError, ReplAbortedError, ReplBusyError, ReplTimeoutError } from './errors';
import { RawRepl } from './rawRepl';
import { MicroPythonSimulator, type SimulatorOptions } from './simulator';

function setup(sim: SimulatorOptions = {}, opts: { maxChunk?: number; signal?: AbortSignal } = {}, replOpts: ConstructorParameters<typeof RawRepl>[1] = {}) {
  const board = new MicroPythonSimulator({ tickMs: 1, ...sim });
  const channel = board.createChannel(opts);
  const repl = new RawRepl(channel, { classicChunkDelayMs: 0, enterTimeoutMs: 300, ...replOpts });
  return { board, channel, repl };
}

async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('RawRepl basics', () => {
  it('enters raw REPL (interrupting first) and executes code', async () => {
    const { board, channel, repl } = setup();
    await repl.enter();
    expect(repl.mode).toBe('raw');
    expect(board.currentMode).toBe('raw');
    expect(channel.writtenText.startsWith('\r\x03\x03')).toBe(true);
    const r = await repl.exec("print('hola')\nprint(1, 'x')");
    expect(r.stdout).toBe('hola\r\n1 x\r\n');
    expect(r.stderr).toBe('');
  });

  it('open() = enter()', async () => {
    const { channel, board } = setup();
    const repl = await RawRepl.open(channel, { classicChunkDelayMs: 0 });
    expect(repl.mode).toBe('raw');
    expect(board.currentMode).toBe('raw');
  });

  it('enters automatically on the first exec', async () => {
    const { repl } = setup();
    expect(repl.mode).toBe('unknown');
    expect((await repl.exec("print('x')")).stdout).toBe('x\r\n');
  });

  it('turns a Python exception into a typed RemoteError and stays usable', async () => {
    const { repl } = setup();
    const err = await repl.exec("raise ValueError('boom')").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RemoteError);
    const re = err as RemoteError;
    expect(re.type).toBe('ValueError');
    expect(re.remoteMessage).toBe('boom');
    expect(re.frames[0]?.file).toBe('<stdin>');
    expect((await repl.exec("print('still ok')")).stdout).toBe('still ok\r\n');
  });

  it('execCapture returns the error instead of throwing, with stdout kept', async () => {
    const { repl } = setup();
    const r = await repl.execCapture("print('before')\nraise OSError('x')");
    expect(r.stdout).toBe('before\r\n');
    expect(r.error?.type).toBe('OSError');
  });

  it('execJson parses the last JSON line', async () => {
    const { repl } = setup();
    expect(await repl.execJson<number[]>("print('noise')\nprint('[1, 2]')")).toEqual([1, 2]);
    await expect(repl.execJson("print('nope')")).rejects.toThrow(/malformed/);
    await expect(repl.execJson('pass')).rejects.toThrow(/no data/);
  });

  it('exit() returns to the friendly prompt; the next exec re-enters', async () => {
    const { repl, board } = setup();
    await repl.enter();
    await repl.exit();
    expect(repl.mode).toBe('friendly');
    expect(board.currentMode).toBe('friendly');
    await repl.exec("print('again')");
    expect(board.currentMode).toBe('raw');
  });

  it('decodes UTF-8 output', async () => {
    const { repl } = setup();
    expect((await repl.exec("print('añ日本')")).stdout).toBe('añ日本\r\n');
  });
});

describe('transport robustness', () => {
  it.each([1, 2, 3, 7])('survives output delivered in %i-byte pieces', async (maxChunk) => {
    const { repl } = setup({}, { maxChunk });
    await repl.enter();
    const r = await repl.exec("print('partial reads')");
    expect(r.stdout).toBe('partial reads\r\n');
    await expect(repl.exec("raise KeyError('k')")).rejects.toBeInstanceOf(RemoteError);
  });

  it('survives byte-by-byte delivery in raw-paste and classic mode', async () => {
    for (const rawPaste of ['on', 'off'] as const) {
      const { repl } = setup({ rawPaste }, { maxChunk: 1 });
      expect((await repl.exec("print('abc')")).stdout).toBe('abc\r\n');
    }
  });

  it('is not confused by stale prompt-like bytes left in the line before connecting', async () => {
    const { repl, channel } = setup();
    channel.push(new TextEncoder().encode('>>> junk\x04>\x04\x04OK>'));
    expect((await repl.exec("print('ok')")).stdout).toBe('ok\r\n');
  });
});

describe('raw-paste', () => {
  it('uses raw-paste when supported, with window flow control for large programs', async () => {
    const { repl, board } = setup({ windowSize: 32 });
    const big = Array.from({ length: 80 }, (_, i) => `print('line ${i}')`).join('\n');
    const r = await repl.exec(big);
    expect(r.stdout.split('\r\n').filter(Boolean)).toHaveLength(80);
    expect(board.pasteCount).toBe(1);
    expect(repl.rawPasteSupported).toBe(true);
    expect(board.history[0]).toBe(big);
  });

  it('never sends more than the window allows before a 0x01 increment', async () => {
    const { repl, channel, board } = setup({ windowSize: 16 });
    await repl.enter();
    const sizes: number[] = [];
    const orig = channel.write.bind(channel);
    channel.write = async (d) => {
      sizes.push(d.length);
      return orig(d);
    };
    const code = Array.from({ length: 12 }, (_, i) => `print(${i})`).join('\n');
    await repl.exec(code);
    expect(board.pasteCount).toBe(1);
    expect(board.history.at(-1)).toBe(code);
    const codeWrites = sizes.slice(1, -1); // handshake first, EOT last
    expect(codeWrites.length).toBeGreaterThan(3);
    expect(Math.max(...codeWrites)).toBeLessThanOrEqual(16);
    expect(codeWrites.reduce((a, b) => a + b, 0)).toBe(code.length);
  });

  it('falls back to classic raw on old firmware that re-prints the banner', async () => {
    const { repl, board } = setup({ rawPaste: 'off' });
    expect((await repl.exec("print('classic')")).stdout).toBe('classic\r\n');
    expect(board.pasteCount).toBe(0);
    expect(repl.rawPasteSupported).toBe(false);
    // second call does not even try again
    const writtenBefore = board.history.length;
    await repl.exec("print('two')");
    expect(board.history.length).toBe(writtenBefore + 1);
  });

  it('falls back when the firmware answers R\\x00 (understood but disabled)', async () => {
    const { repl, board } = setup({ rawPaste: 'r0' });
    expect((await repl.exec("print('r0')")).stdout).toBe('r0\r\n');
    expect(board.pasteCount).toBe(0);
    expect(repl.rawPasteSupported).toBe(false);
  });

  it('can be disabled by the caller', async () => {
    const { repl, board, channel } = setup({}, {}, { rawPaste: false });
    await repl.exec("print('x')");
    expect(board.pasteCount).toBe(0);
    expect(channel.written.includes(5)).toBe(false);
  });

  it('classic mode sends code in bounded writes', async () => {
    const { repl, channel } = setup({ rawPaste: 'off' }, {}, { classicChunkSize: 10 });
    const writes: number[] = [];
    const orig = channel.write.bind(channel);
    channel.write = async (d) => {
      writes.push(d.length);
      return orig(d);
    };
    await repl.exec("print('a long enough line to need several writes')");
    expect(writes.filter((n) => n > 10)).toEqual([]);
    expect(writes.filter((n) => n === 10).length).toBeGreaterThan(3);
  });
});

describe('when the board is not running MicroPython', () => {
  it.each([
    ['rom-download', 'rom-download'],
    ['empty-flash', 'empty-flash'],
    ['other', 'other-firmware'],
    ['silent', 'silent'],
  ] as const)('%s -> NoReplError(%s)', async (firmware, reason) => {
    const { repl } = setup({ firmware });
    const err = await repl.enter().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NoReplError);
    expect((err as NoReplError).reason).toBe(reason);
    expect(repl.mode).toBe('unknown');
  });

  it('exec also surfaces NoReplError', async () => {
    const { repl } = setup({ firmware: 'silent' });
    await expect(repl.exec('pass')).rejects.toBeInstanceOf(NoReplError);
  });
});

describe('timeouts, recovery and cancellation', () => {
  it('times out a program that never ends, interrupts it and keeps the REPL usable', async () => {
    const { repl, board } = setup();
    const err = await repl.exec("print('start')\nwhile True:\n    print('tick')", { timeoutMs: 80 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReplTimeoutError);
    expect((err as ReplTimeoutError).phase).toBe('stdout');
    expect((err as ReplTimeoutError).partial).toContain('tick');
    expect(board.isRunning).toBe(false);
    expect(repl.mode).toBe('raw');
    expect((await repl.exec("print('back')")).stdout).toBe('back\r\n');
  });

  it('streams onStdout while a program runs', async () => {
    const { repl } = setup();
    const seen: string[] = [];
    const err = await repl.exec("while True:\n    print('t')", { timeoutMs: 60, onStdout: (t) => seen.push(t) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReplTimeoutError);
    expect(seen.join('')).toMatch(/^(t\r\n)+$/);
  });

  it('an unanswered exec ack is a timeout, not a hang', async () => {
    const { repl, board } = setup({ rawPaste: 'off' });
    await repl.enter();
    board.attach(() => undefined); // the board stops talking
    const err = await repl.exec('pass', { timeoutMs: 100 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReplTimeoutError);
    expect((err as ReplTimeoutError).phase).toBe('exec-ack');
    expect(repl.mode).toBe('unknown');
  });

  it('aborting the channel signal rejects with an AbortError-named error', async () => {
    const ctl = new AbortController();
    const { repl } = setup({}, { signal: ctl.signal });
    await repl.enter();
    const p = repl.exec("while True:\n    print('x')", { timeoutMs: 5000 }).catch((e: unknown) => e);
    setTimeout(() => ctl.abort(), 20);
    const err = await p;
    expect(err).toBeInstanceOf(ReplAbortedError);
    expect((err as Error).name).toBe('AbortError');
    await expect(repl.exec('pass')).rejects.toBeInstanceOf(ReplAbortedError);
  });

  it('serialises concurrent execs', async () => {
    const { repl } = setup();
    const results = await Promise.all([1, 2, 3, 4].map((i) => repl.exec(`print(${i})`)));
    expect(results.map((r) => r.stdout.trim())).toEqual(['1', '2', '3', '4']);
  });
});

describe('streaming', () => {
  it('streams output and stops with Ctrl-C', async () => {
    const { repl, board } = setup();
    const chunks: string[] = [];
    const s = repl.stream("print('go')\nwhile True:\n    print('tick')", { onOutput: (t) => chunks.push(t) });
    await waitFor(() => chunks.join('').includes('tick'));
    expect(board.isRunning).toBe(true);
    await s.stop();
    const result = await s.done;
    expect(result.stopped).toBe(true);
    expect(result.lost).toBe(false);
    expect(result.error).toBeUndefined();
    expect(chunks.join('')).toContain('go\r\n');
    expect(chunks.join('')).toContain('tick\r\n');
    expect(result.stdout).toBe(chunks.join(''));
    expect(board.isRunning).toBe(false);
    expect((await repl.exec("print('free')")).stdout).toBe('free\r\n');
  });

  it('rejects other execs while a program runs, and a second stream', async () => {
    const { repl } = setup();
    const s = repl.stream("while True:\n    print('t')");
    await expect(repl.exec('pass')).rejects.toBeInstanceOf(ReplBusyError);
    expect(() => repl.stream('pass')).toThrow(ReplBusyError);
    await s.stop();
    await s.done;
  });

  it('a finite program ends by itself and reports its exception without rejecting', async () => {
    const { repl } = setup();
    const s = repl.stream("print('one')\nraise RuntimeError('bad')");
    const r = await s.done;
    expect(r.stopped).toBe(false);
    expect(r.stdout).toBe('one\r\n');
    expect(r.error?.type).toBe('RuntimeError');
  });

  it('stop() twice is harmless', async () => {
    const { repl, board } = setup();
    const s = repl.stream("while True:\n    print('t')");
    await waitFor(() => board.isRunning);
    await Promise.all([s.stop(), s.stop()]);
    expect((await s.done).stopped).toBe(true);
  });
});

describe('soft reset', () => {
  it("'raw' stays in raw mode with a fresh interpreter", async () => {
    const { repl, board } = setup();
    await repl.enter();
    await repl.softReset('raw');
    expect(repl.mode).toBe('raw');
    expect(board.currentMode).toBe('raw');
    expect((await repl.exec("print('fresh')")).stdout).toBe('fresh\r\n');
  });

  it('enter({softReset}) resets after entering', async () => {
    const { repl } = setup();
    await repl.enter({ softReset: true });
    expect(repl.mode).toBe('raw');
    expect((await repl.exec("print('ok')")).stdout).toBe('ok\r\n');
  });

  it("'run' leaves raw mode so main.py can start", async () => {
    const { repl, board } = setup();
    await repl.enter();
    await repl.softReset('run');
    expect(board.currentMode).toBe('friendly');
    expect(repl.mode).toBe('unknown');
    expect((await repl.exec("print('re-entered')")).stdout).toBe('re-entered\r\n');
  });

  it('hardReset needs transport support', async () => {
    const { repl, channel } = setup();
    await repl.hardReset();
    expect(channel.hardResets).toBe(1);
    const bare = new RawRepl({ ...channel, write: channel.write.bind(channel), read: channel.read.bind(channel), signal: channel.signal } as never);
    await expect(bare.hardReset()).rejects.toThrow(/cannot reset/);
  });
});
