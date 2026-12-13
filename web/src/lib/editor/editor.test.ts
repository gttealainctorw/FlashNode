import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast } from '../../design/contrast';
import { demoMicroPython } from '../repo/demo';
import { apiWords, ARDUINO, documentWords, MICROPYTHON } from './completions';
import { bracketIssues, MAX_PROBLEMS, syntaxProblems } from './diagnostics';
import { indentSize, languageKey, languageOf } from './languages';
import { layeredCss, LAYER, mergeModules, StyleModule } from './styleMod';

describe('languages', () => {
  it.each([
    ['main.py', 'python'],
    ['lib/x.PYI', 'python'],
    ['sketch/sketch.ino', 'cpp'],
    ['src/main.cpp', 'cpp'],
    ['include/config.h', 'cpp'],
    ['a.c', 'cpp'],
    ['README.md', 'text'],
    ['platformio.ini', 'text'],
    ['Makefile', 'text'],
  ] as const)('%s -> %s', (path, lang) => {
    expect(languageOf(path)).toBe(lang);
  });

  it('indents like PEP 8 and the Arduino IDE', () => {
    expect(indentSize('python')).toBe(4);
    expect(indentSize('cpp')).toBe(2);
    expect(indentSize('text')).toBe(4);
    expect(languageKey('cpp')).toBe('editor.lang.cpp');
  });
});

describe('syntax problems', () => {
  const VALID = [
    'import machine\nfrom time import sleep\n\nled = machine.Pin(2, machine.Pin.OUT)\nwhile True:\n    led.value(not led.value())\n    sleep(0.5)\n',
    'async def main():\n    await asyncio.sleep_ms(10)\n\nclass A:\n    def f(self, x: int) -> int:\n        return x ** 2 if x else -x\n',
    'print(f"{1+2=}")\nx = [i for i in range(3)]\n@micropython.native\ndef g(): pass\n',
    'try:\n    import ujson as json\nexcept ImportError:\n    import json\nd = {"a": 1, **{}}\n',
    'def f(*args, **kw):\n    global X\n    lambda y: y\n    with open("f") as fh:\n        return fh.read()\n',
  ];

  it.each(VALID.map((v, i) => [i, v] as const))('valid MicroPython #%i has no problems', (_i, code) => {
    expect(syntaxProblems(code, 'python')).toEqual([]);
  });

  it('the bundled MicroPython demo has no problems', () => {
    for (const f of demoMicroPython().files) {
      if (!/\.py$/.test(f.path) || f.text === undefined) continue;
      expect(syntaxProblems(f.text, 'python'), f.path).toEqual([]);
    }
  });

  it.each([
    ['def f(:\n    pass\n', 1, 'unclosed'],
    ['def f(x) x\n', 1, 'syntax'],
    ['while True\n    print(1)\n', 1, 'syntax'],
    ['if x:\nprint(1)\n', 2, 'syntax'],
    ['x = 1\nprint("hola"\nx = 2\n', 2, 'unclosed'],
    ['a = (1, 2\n', 1, 'unclosed'],
    ['d = {"a": [1, 2}\n', 1, 'unmatched'],
    ['x = 1)\n', 1, 'unmatched'],
  ] as const)('reports %j on line %i (%s)', (code, line, kind) => {
    const found = syntaxProblems(code, 'python');
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]!.line).toBe(line);
    expect(found[0]!.kind).toBe(kind);
    for (const p of found) {
      expect(p.to).toBeGreaterThan(p.from);
      expect(p.to).toBeLessThanOrEqual(code.length);
      expect(p.col).toBeGreaterThanOrEqual(1);
    }
  });

  it('points an unclosed bracket at the bracket itself, not where the parser gave up', () => {
    const code = 'x = 1\nprint("hola"\ny = 2\nz = 3\n';
    const found = syntaxProblems(code, 'python');
    expect(found).toEqual([{ kind: 'unclosed', from: 11, to: 12, line: 2, col: 6 }]);
    expect(code[found[0]!.from]).toBe('(');
  });

  it('counts brackets outside strings and comments only', () => {
    const tricky = ['s = "(" + \'[\' + """{', '(""" # ) ]', 't = f"{x}" + r"\\(" + b\'\\\'(\'', ''].join('\n');
    expect(bracketIssues(tricky)).toEqual({ unclosed: [], unmatched: [] });
    expect(syntaxProblems(tricky, 'python')).toEqual([]);
    expect(bracketIssues('f(a[0], {1: (2)})\n')).toEqual({ unclosed: [], unmatched: [] });
    expect(bracketIssues('f(\n  1,\n')).toEqual({ unclosed: [1], unmatched: [] });
    expect(bracketIssues('x = ]')).toEqual({ unclosed: [], unmatched: [4] });
  });

  it('reports at most one problem per line, in order, and caps the total', () => {
    const many = Array.from({ length: 300 }, () => 'def (:').join('\n');
    const found = syntaxProblems(many, 'python');
    expect(found.length).toBeLessThanOrEqual(MAX_PROBLEMS);
    expect(new Set(found.map((p) => p.line)).size).toBe(found.length);
    expect(found.map((p) => p.from)).toEqual([...found.map((p) => p.from)].sort((a, b) => a - b));
  });

  it('never diagnoses C/C++ or plain text (Arduino macros would give false errors)', () => {
    expect(syntaxProblems('#define X(a) a##_\nvoid setup( { ', 'cpp')).toEqual([]);
    expect(syntaxProblems('def (:', 'text')).toEqual([]);
    expect(syntaxProblems('   \n', 'python')).toEqual([]);
  });
});

describe('completions', () => {
  it.each([
    ['MicroPython', MICROPYTHON],
    ['Arduino', ARDUINO],
  ] as const)('%s words are names, never numbers or pin data', (_n, words) => {
    expect(words.length).toBeGreaterThan(40);
    for (const w of words) {
      expect(w.label).toMatch(/^[A-Za-z_][A-Za-z0-9_]*$/);
      expect(w.label).not.toMatch(/^(GPIO|IO|D)\d+$/);
    }
  });

  it('has the names people reach for first', () => {
    const py = MICROPYTHON.map((w) => w.label);
    for (const n of ['machine', 'Pin', 'sleep_ms', 'WLAN', 'ticks_diff', 'NeoPixel']) expect(py).toContain(n);
    const ino = ARDUINO.map((w) => w.label);
    for (const n of ['pinMode', 'digitalWrite', 'millis', 'begin', 'println', 'INPUT_PULLUP']) expect(ino).toContain(n);
    expect(apiWords('text')).toEqual([]);
  });

  it('collects document words, skipping the one being typed', () => {
    expect(documentWords('sensor = read_sensor()\nsensor\nab x', 'read_sensor')).toEqual(['sensor']);
    expect(documentWords('a'.repeat(5) + ' ' + 'b'.repeat(5), undefined, 1)).toEqual(['aaaaa']);
  });
});

describe('CSP-safe style-mod replacement', () => {
  it('keeps upstream ordering: later modules win, out-of-order ones move', () => {
    const list: string[] = [];
    expect(mergeModules(list, ['a', 'b'])).toBe(true);
    expect(list).toEqual(['a', 'b']);
    expect(mergeModules(list, ['a', 'b'])).toBe(false);
    expect(mergeModules(list, ['c', 'a'])).toBe(true);
    expect(list).toEqual(['c', 'a', 'b']);
    expect(mergeModules(list, ['b', 'a'])).toBe(true);
    expect(list).toEqual(['c', 'b', 'a']);
  });

  it('wraps every rule in the codemirror cascade layer', () => {
    const css = layeredCss([{ getRules: () => '.a {color: red;}' }, { getRules: () => '.b {color: blue;}' }]);
    expect(css).toBe(`@layer ${LAYER} {\n.a {color: red;}\n.b {color: blue;}\n}`);
  });

  it('builds rules like upstream (same constructor and names)', () => {
    const m = new StyleModule({ '.x': { color: 'red', '&:hover': { color: 'blue' } } });
    expect(m.getRules()).toContain('.x {color: red;}');
    expect(m.getRules()).toContain('.x:hover {color: blue;}');
    expect(StyleModule.newName()).not.toBe(StyleModule.newName());
  });

  it('mounts into a constructable stylesheet adopted by the document, never a <style> tag', () => {
    const sheets: FakeSheet[] = [];
    class FakeSheet {
      text = '';
      constructor() {
        sheets.push(this);
      }
      replaceSync(text: string): void {
        this.text = text;
      }
    }
    const created: string[] = [];
    const doc = {
      adoptedStyleSheets: [] as unknown[],
      head: {},
      createElement: (tag: string) => {
        created.push(tag);
        return {};
      },
      defaultView: { CSSStyleSheet: FakeSheet },
    };
    const a = new StyleModule({ '.a': { color: 'red' } });
    const b = new StyleModule({ '.b': { color: 'blue' } });
    StyleModule.mount(doc as unknown as Document, [a, b]);
    StyleModule.mount(doc as unknown as Document, a);
    expect(created).toEqual([]);
    expect(sheets).toHaveLength(1);
    expect(doc.adoptedStyleSheets).toEqual([sheets[0]]);
    expect(sheets[0]!.text).toContain(`@layer ${LAYER}`);
    expect(sheets[0]!.text.indexOf('.a')).toBeLessThan(sheets[0]!.text.indexOf('.b'));
  });
});

describe('editor theme', () => {
  const css = readFileSync(join(__dirname, '..', '..', 'panels', 'editor', 'editor.css'), 'utf8').replace(/\r\n/g, '\n');
  const tokensCss = readFileSync(join(__dirname, '..', '..', 'design', 'tokens.css'), 'utf8').replace(/\r\n/g, '\n');

  function block(source: string, selector: string): Record<string, string> {
    const start = source.indexOf(selector);
    expect(start, selector).toBeGreaterThanOrEqual(0);
    const body = source.slice(source.indexOf('{', start) + 1, source.indexOf('\n}', start));
    const out: Record<string, string> = {};
    for (const m of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) out[m[1]!] = m[2]!;
    return out;
  }

  const themes = [
    ['dark', block(css, ":root,\n:root[data-theme='dark']"), block(tokensCss, ":root,\n:root[data-theme='dark']")],
    ['light', block(css, ":root[data-theme='light']"), block(tokensCss, ":root[data-theme='light']")],
  ] as const;

  it.each(themes)('%s: the editor background is the sunken surface of the design tokens', (_n, ed, tokens) => {
    expect(ed['ed-bg']).toBe(tokens['surface-sunken']);
  });

  it.each(themes)('%s: every syntax colour and the line numbers pass WCAG AA (4.5:1)', (_n, ed) => {
    const colours = Object.entries(ed).filter(([k]) => k.startsWith('syn-') || k === 'ed-gutter');
    expect(colours.length).toBeGreaterThanOrEqual(12);
    for (const [k, v] of colours) expect(contrast(v, ed['ed-bg']!), k).toBeGreaterThanOrEqual(4.5);
  });

  it('uses no remote resources, imports or inline data the CSP would block', () => {
    expect(css).not.toMatch(/@import|url\(/);
  });
});
