import { describe, expect, it } from 'vitest';
import { classifyNoRepl, NoReplError, parseTraceback, RemoteError } from './errors';

describe('parseTraceback', () => {
  it('parses frames, type, message and errno', () => {
    const tb = 'Traceback (most recent call last):\r\n  File "<stdin>", line 3, in <module>\r\n  File "main.py", line 12, in blink\r\nOSError: [Errno 2] ENOENT\r\n';
    const p = parseTraceback(tb);
    expect(p.type).toBe('OSError');
    expect(p.message).toBe('[Errno 2] ENOENT');
    expect(p.errno).toBe(2);
    expect(p.frames).toEqual([
      { file: '<stdin>', line: 3, fn: '<module>' },
      { file: 'main.py', line: 12, fn: 'blink' },
    ]);
    expect(p.lines).toHaveLength(4);
  });

  it('handles a bare exception name, KeyboardInterrupt and syntax errors', () => {
    expect(parseTraceback('Traceback (most recent call last):\r\n  File "<stdin>", line 1, in <module>\r\nKeyboardInterrupt: \r\n')).toMatchObject({ type: 'KeyboardInterrupt', message: '' });
    expect(parseTraceback('Traceback (most recent call last):\n  File "<stdin>", line 1\nSyntaxError: invalid syntax\n')).toMatchObject({ type: 'SyntaxError', message: 'invalid syntax' });
    expect(parseTraceback('MemoryError: memory allocation failed, allocating 4096 bytes').message).toBe('memory allocation failed, allocating 4096 bytes');
    expect(parseTraceback('')).toMatchObject({ type: '', message: '', frames: [] });
  });
});

describe('RemoteError', () => {
  it('exposes the parsed traceback', () => {
    const e = new RemoteError('Traceback (most recent call last):\r\n  File "<stdin>", line 1, in <module>\r\nValueError: bad\r\n');
    expect(e.code).toBe('remote');
    expect(e.type).toBe('ValueError');
    expect(e.remoteMessage).toBe('bad');
    expect(e.message).toBe('ValueError: bad');
    expect(e.isInterrupt).toBe(false);
    expect(new RemoteError('KeyboardInterrupt: ').isInterrupt).toBe(true);
  });
});

describe('classifyNoRepl', () => {
  it.each([
    ['', 'silent'],
    ['  \r\n', 'silent'],
    ['rst:0x1 (POWERON),boot:0x0 (DOWNLOAD(USB/UART0))\r\nwaiting for download\r\n', 'rom-download'],
    ['rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)\r\ninvalid header: 0xffffffff\r\n', 'empty-flash'],
    ['Guru Meditation Error: Core 0 panic\'ed (LoadProhibited)', 'crash-loop'],
    ['\x1b[0;32mI (320) wifi: connected\x1b[0m', 'other-firmware'],
    ['MicroPython v1.24 on ...\r\n>>> ', 'unresponsive'],
  ])('%j -> %s', (text, reason) => {
    expect(classifyNoRepl(text)).toBe(reason);
  });

  it('NoReplError keeps a bounded sample', () => {
    const e = new NoReplError('other-firmware', 'x'.repeat(1000));
    expect(e.sample).toHaveLength(400);
    expect(e.code).toBe('no-repl');
  });
});
