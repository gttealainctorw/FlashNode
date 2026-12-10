import { describe, expect, it } from 'vitest';
import { TermBuffer } from './term';

describe('TermBuffer', () => {
  it('handles newlines, carriage returns and backspace (REPL echo)', () => {
    const t = new TermBuffer();
    t.write('>>> helo\b \bp\r\n');
    expect(t.text()).toBe('>>> help\n');
    t.write('abc\rX');
    expect(t.text()).toBe('>>> help\nXbc');
  });

  it('strips ANSI colours and honours erase-to-end-of-line', () => {
    const t = new TermBuffer();
    t.write('\x1b[0;32mI (123) boot: ok\x1b[0m\n');
    expect(t.text()).toBe('I (123) boot: ok\n');
    t.write('hello world\x1b[5D\x1b[K');
    expect(t.text()).toBe('I (123) boot: ok\nhello ');
  });

  it('waits for the rest of an escape sequence split across chunks', () => {
    const t = new TermBuffer();
    t.write('a\x1b[3');
    t.write('1mb');
    expect(t.text()).toBe('ab');
  });

  it('drops markup-looking text as plain characters (it is rendered via textContent)', () => {
    const t = new TermBuffer();
    t.write('<img src=x onerror=alert(1)>');
    expect(t.text()).toBe('<img src=x onerror=alert(1)>');
  });

  it('keeps at most maxLines lines', () => {
    const t = new TermBuffer(3);
    t.write('1\n2\n3\n4\n5');
    expect(t.text()).toBe('3\n4\n5');
  });

  it('ignores other control characters', () => {
    const t = new TermBuffer();
    t.write('a\x00\x07b');
    expect(t.text()).toBe('ab');
  });
});
