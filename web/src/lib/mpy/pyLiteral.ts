/**
 * Safe construction of MicroPython source: every dynamic value (paths, SSIDs, base64 chunks...) goes through
 * `pyStr` / `pyLit`, which produce pure-ASCII, single-line literals. No user string is ever concatenated into code
 * unescaped. The inverse (`parsePyLiteral`) exists so the simulator can read the arguments back.
 *
 * Every generated program has the shape:
 *
 *   #fn:<name>
 *   a=(<arg0>,<arg1>,)
 *   <fixed body that only reads a[0], a[1]...>
 *
 * so the body is a constant per operation and the arguments live on one literal line.
 */

export type PyValue = string | number | boolean | null | readonly PyValue[];

const hex = (n: number, width: number): string => n.toString(16).padStart(width, '0');

/** Python string literal (single-quoted), ASCII only, no raw control characters (so never a stray Ctrl-D/Ctrl-A). */
export function pyStr(s: string): string {
  let out = "'";
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0xfffd;
    if (ch === '\\') out += '\\\\';
    else if (ch === "'") out += "\\'";
    else if (cp === 0x0a) out += '\\n';
    else if (cp === 0x0d) out += '\\r';
    else if (cp === 0x09) out += '\\t';
    else if (cp < 0x20 || cp === 0x7f) out += '\\x' + hex(cp, 2);
    else if (cp < 0x7f) out += ch;
    else if (cp >= 0xd800 && cp <= 0xdfff) out += '\\ufffd'; // lone surrogate
    else if (cp <= 0xffff) out += '\\u' + hex(cp, 4);
    else out += '\\U' + hex(cp, 8);
  }
  return out + "'";
}

/** Python literal for strings, integers, booleans, None and (nested) lists. */
export function pyLit(v: PyValue): string {
  if (v === null) return 'None';
  if (typeof v === 'string') return pyStr(v);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new RangeError('Cannot encode a non-finite number as a Python literal');
    return String(v);
  }
  return '[' + v.map(pyLit).join(',') + ']';
}

const FN_NAME = /^[a-z][a-z0-9_]*$/;

/** Builds the standard program (see file header). `body` must be a fixed template, never user data. */
export function fnSnippet(name: string, args: readonly PyValue[], body: string): string {
  if (!FN_NAME.test(name)) throw new Error(`Invalid snippet name: ${name}`);
  const tuple = args.length === 0 ? '()' : '(' + args.map(pyLit).join(',') + ',)';
  return `#fn:${name}\na=${tuple}\n${body.replace(/^\n+/, '').replace(/\n*$/, '\n')}`;
}

/** Reads the name and arguments back from a program built with `fnSnippet`; null for any other code. */
export function parseFnSnippet(code: string): { name: string; args: PyValue[] } | null {
  const m = /^#fn:([a-z][a-z0-9_]*)\na=(.*)\n/.exec(code);
  if (!m) return null;
  const parsed = parsePyLiteral(m[2] ?? '');
  return { name: m[1] ?? '', args: Array.isArray(parsed) ? [...(parsed as PyValue[])] : [] };
}

/** Minimal parser for the literals `pyLit` emits (plus tuples, double quotes and \x/\u/\U escapes). */
export function parsePyLiteral(src: string): PyValue {
  let i = 0;
  const fail = (msg: string): never => {
    throw new SyntaxError(`${msg} at ${i} in ${JSON.stringify(src.slice(0, 60))}`);
  };
  const ws = (): void => {
    while (i < src.length && /\s/.test(src[i] ?? '')) i++;
  };
  const str = (): string => {
    const quote = src[i++];
    let out = '';
    for (;;) {
      if (i >= src.length) fail('Unterminated string');
      const c = src[i++] as string;
      if (c === quote) return out;
      if (c !== '\\') {
        out += c;
        continue;
      }
      const e = src[i++];
      switch (e) {
        case 'n': out += '\n'; break;
        case 'r': out += '\r'; break;
        case 't': out += '\t'; break;
        case '\\': out += '\\'; break;
        case "'": out += "'"; break;
        case '"': out += '"'; break;
        case 'x':
        case 'u':
        case 'U': {
          const len = e === 'x' ? 2 : e === 'u' ? 4 : 8;
          const digits = src.slice(i, i + len);
          if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(digits)) fail('Bad escape');
          out += String.fromCodePoint(parseInt(digits, 16));
          i += len;
          break;
        }
        default:
          fail('Unknown escape');
      }
    }
  };
  const seq = (close: string): PyValue[] => {
    const items: PyValue[] = [];
    i++; // opening bracket
    for (;;) {
      ws();
      if (src[i] === close) {
        i++;
        return items;
      }
      items.push(value());
      ws();
      if (src[i] === ',') i++;
      else if (src[i] !== close) fail('Expected , or closing bracket');
    }
  };
  const value = (): PyValue => {
    ws();
    const c = src[i];
    if (c === "'" || c === '"') return str();
    if (c === '[') return seq(']');
    if (c === '(') return seq(')');
    const rest = src.slice(i);
    const word = /^(None|True|False)\b/.exec(rest);
    if (word) {
      i += (word[1] as string).length;
      return word[1] === 'None' ? null : word[1] === 'True';
    }
    const num = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(rest);
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    return fail('Unexpected token');
  };
  const result = value();
  ws();
  if (i < src.length) fail('Trailing characters');
  return result;
}
