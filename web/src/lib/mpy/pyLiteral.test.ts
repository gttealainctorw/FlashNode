import { describe, expect, it } from 'vitest';
import { fnSnippet, parseFnSnippet, parsePyLiteral, pyLit, pyStr } from './pyLiteral';

describe('pyStr', () => {
  it('quotes plain text', () => {
    expect(pyStr('/lib/main.py')).toBe("'/lib/main.py'");
  });

  it('escapes quotes, backslashes and control characters (no raw Ctrl-D/Ctrl-A/newline ever reaches the REPL)', () => {
    const nasty = "a'b\\c\nd\re\tf\x04g\x01h\x00i\x7f";
    const lit = pyStr(nasty);
    expect(lit).toBe("'a\\'b\\\\c\\nd\\re\\tf\\x04g\\x01h\\x00i\\x7f'");
    // eslint-disable-next-line no-control-regex
    expect(/[\x00-\x1f\x7f]/.test(lit)).toBe(false);
  });

  it('keeps the output ASCII for unicode, emoji and lone surrogates', () => {
    expect(pyStr('café')).toBe("'caf\\u00e9'");
    expect(pyStr('😀')).toBe("'\\U0001f600'");
    expect(pyStr('\ud800')).toBe("'\\ufffd'");
    expect(/^[\x20-\x7e]*$/.test(pyStr('ñ日本😀'))).toBe(true);
  });

  it('a string that tries to break out of the literal stays one literal', () => {
    const attack = "x'); import os; os.remove('/main.py'); ('";
    const lit = pyStr(attack);
    expect(parsePyLiteral(lit)).toBe(attack);
    // the only unescaped quotes are the delimiters
    expect(lit.slice(1, -1).replace(/\\'/g, '')).not.toContain("'");
  });

  it('round-trips arbitrary strings through parsePyLiteral', () => {
    const samples = ['', 'abc', "it's", '"dq"', '\\', '\\\\n', 'línea\nnueva', '\u0000\u001f\u007f', '日本語', '😀 ok', 'a\u2028b'];
    for (const s of samples) expect(parsePyLiteral(pyStr(s))).toBe(s);
    // pseudo-random fuzz over the BMP and some astral characters
    let seed = 12345;
    const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 0x100000000;
    for (let i = 0; i < 200; i++) {
      let s = '';
      for (let j = 0; j < 20; j++) {
        const r = rnd();
        s += r < 0.5 ? String.fromCharCode(Math.floor(rnd() * 128)) : r < 0.9 ? String.fromCharCode(0xa0 + Math.floor(rnd() * 0x2000)) : String.fromCodePoint(0x1f300 + Math.floor(rnd() * 200));
      }
      expect(parsePyLiteral(pyStr(s))).toBe(s);
    }
  });
});

describe('pyLit / fnSnippet', () => {
  it('encodes scalars and lists', () => {
    expect(pyLit(null)).toBe('None');
    expect(pyLit(true)).toBe('True');
    expect(pyLit(false)).toBe('False');
    expect(pyLit(-12)).toBe('-12');
    expect(pyLit(['a', 1, [2, null]])).toBe("['a',1,[2,None]]");
    expect(() => pyLit(Number.NaN)).toThrow(RangeError);
    expect(() => pyLit(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('builds the standard program and reads it back', () => {
    const code = fnSnippet('demo', ['/a b/it\'s.py', 7, null, true], 'print(a[0])');
    expect(code).toBe("#fn:demo\na=('/a b/it\\'s.py',7,None,True,)\nprint(a[0])\n");
    expect(parseFnSnippet(code)).toEqual({ name: 'demo', args: ["/a b/it's.py", 7, null, true] });
  });

  it('handles zero arguments and rejects bad names', () => {
    expect(fnSnippet('x', [], 'pass')).toBe('#fn:x\na=()\npass\n');
    expect(parseFnSnippet('#fn:x\na=()\npass\n')?.args).toEqual([]);
    expect(() => fnSnippet('Bad Name', [], 'pass')).toThrow();
    expect(parseFnSnippet('print(1)')).toBeNull();
  });
});

describe('parsePyLiteral', () => {
  it('parses tuples, nested lists, double quotes and escapes', () => {
    expect(parsePyLiteral('("a", [1, 2], None, False,)')).toEqual(['a', [1, 2], null, false]);
    expect(parsePyLiteral("'\\x41\\u00e9\\U0001f600'")).toBe('Aé😀');
  });

  it('rejects malformed input', () => {
    expect(() => parsePyLiteral("'abc")).toThrow(SyntaxError);
    expect(() => parsePyLiteral('foo')).toThrow(SyntaxError);
    expect(() => parsePyLiteral("'a' 'b'")).toThrow(SyntaxError);
    expect(() => parsePyLiteral("'\\q'")).toThrow(SyntaxError);
    expect(() => parsePyLiteral("'\\xZZ'")).toThrow(SyntaxError);
  });
});
