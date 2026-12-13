/**
 * Syntax problems for the editor's "Problems" panel and gutter. Python only:
 *
 * - brackets that are never closed, or closed without being opened, are reported where the bracket is (the parser
 *   alone would only notice lines later, where it gives up);
 * - everything else `@lezer/python` cannot parse becomes a generic syntax error, one per line.
 *
 * C/C++ is not diagnosed (Arduino's preprocessor and macros make a plain C++ grammar report false errors), it only
 * gets highlighting.
 */
import { parser as pythonParser } from '@lezer/python';
import type { EditorLang } from './languages';

export type ProblemKind = 'syntax' | 'unclosed' | 'unmatched';

export interface Problem {
  readonly kind: ProblemKind;
  readonly from: number;
  readonly to: number;
  /** 1-based line and column, for the panel. */
  readonly line: number;
  readonly col: number;
}

export const MAX_PROBLEMS = 100;

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineOf(starts: readonly number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSE: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/**
 * Bracket balance of Python source, skipping comments and string literals (single, double, triple-quoted, with any
 * prefix). Returns the positions of unclosed openers and of closers without a matching opener. Exported for tests.
 */
export function bracketIssues(text: string): { unclosed: number[]; unmatched: number[] } {
  const stack: { ch: string; pos: number }[] = [];
  const unmatched: number[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '#') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const triple = text.startsWith(c.repeat(3), i);
      const quote = triple ? c.repeat(3) : c;
      i += quote.length;
      while (i < text.length) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text.startsWith(quote, i)) {
          i += quote.length;
          break;
        }
        // A single-quoted string ends at the line end even when unterminated: the parser reports that one.
        if (!triple && text[i] === '\n') break;
        i++;
      }
      continue;
    }
    if (OPEN[c]) stack.push({ ch: c, pos: i });
    else if (CLOSE[c]) {
      const top = stack[stack.length - 1];
      if (top && top.ch === CLOSE[c]) stack.pop();
      else unmatched.push(i);
    }
    i++;
  }
  return { unclosed: stack.map((s) => s.pos), unmatched };
}

export function syntaxProblems(text: string, lang: EditorLang): Problem[] {
  if (lang !== 'python' || text.trim() === '') return [];
  const starts = lineStarts(text);
  const byLine = new Map<number, Problem>();
  const add = (kind: ProblemKind, from: number, to: number): void => {
    const line = lineOf(starts, from);
    if (byLine.has(line) || byLine.size >= MAX_PROBLEMS) return;
    byLine.set(line, { kind, from, to, line: line + 1, col: from - starts[line]! + 1 });
  };

  // Bracket problems first: they name the real cause, and the parser's own errors after an unclosed bracket are
  // only its consequence, so those are dropped.
  const brackets = bracketIssues(text);
  for (const pos of brackets.unmatched) add('unmatched', pos, pos + 1);
  for (const pos of brackets.unclosed) add('unclosed', pos, pos + 1);
  const firstUnclosed = brackets.unclosed.length > 0 ? Math.min(...brackets.unclosed) : Infinity;

  pythonParser.parse(text).iterate({
    enter(node) {
      if (!node.type.isError) return;
      if (byLine.size >= MAX_PROBLEMS) return false;
      if (node.from > firstUnclosed) return false;
      // Zero-width error nodes sit right where the parser gave up: point at the character there (or the one before at EOF).
      let from = node.from;
      let to = node.to;
      if (to === from) {
        if (from >= text.length) from = Math.max(0, text.length - 1);
        to = Math.min(text.length, from + 1);
      }
      add('syntax', from, to);
      return undefined;
    },
  });
  return [...byLine.values()].sort((a, b) => a.from - b.from);
}
