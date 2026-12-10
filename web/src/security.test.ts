import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const read = (p: string): string => readFileSync(join(root, p), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}

describe('static security checks on the shipped source', () => {
  const files = sourceFiles(join(root, 'src'));
  const all = files.map((f) => [f, readFileSync(f, 'utf8')] as const);

  it('never builds HTML from strings or evaluates code', () => {
    const banned = [/\.innerHTML\s*=/, /\.outerHTML\s*=/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function\s*\(/, /setAttribute\(\s*['"]style['"]/, /dangerouslySetInnerHTML/];
    for (const [file, text] of all) {
      for (const re of banned) expect(text, `${file} matches ${re}`).not.toMatch(re);
    }
  });

  it('only mentions the project GitHub and the SVG namespace as absolute URLs', () => {
    for (const [file, text] of all) {
      for (const m of text.matchAll(/https?:\/\/[A-Za-z0-9][^\s'"`)]*/g)) {
        const url = m[0];
        const ok = url.startsWith('https://github.com/gttealainctorw/FlashNode') || url === 'http://www.w3.org/2000/svg';
        expect(ok, `${file}: ${url}`).toBe(true);
      }
    }
  });

  it('only fetches same-origin paths', () => {
    for (const [file, text] of all) {
      for (const m of text.matchAll(/\bfetch(?:Fn)?\(\s*([^,)]+)/g)) {
        const arg = m[1]!.trim();
        expect(/^['"`]\//.test(arg) || /^firmwareUrl\(/.test(arg) || arg === 'url', `${file}: fetch(${arg})`).toBe(true);
      }
    }
  });
});

describe('headers', () => {
  const headers = read('public/_headers');
  const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)?.[1]?.trim() ?? '';

  it('ships the strict CSP and companion headers', () => {
    for (const d of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "connect-src 'self'", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", 'upgrade-insecure-requests']) {
      expect(csp, d).toContain(d);
    }
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    expect(headers).toContain('X-Content-Type-Options: nosniff');
    expect(headers).toContain('Referrer-Policy: no-referrer');
    expect(headers).toContain('Permissions-Policy: serial=(self), usb=(), camera=(), microphone=(), geolocation=()');
    expect(headers).toContain('Cross-Origin-Opener-Policy: same-origin');
    expect(headers).toContain('Strict-Transport-Security: max-age=31536000');
    expect(headers).toMatch(/\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
    expect(headers).toMatch(/\/firmware\/catalog\.json\n\s+Cache-Control: public, max-age=\d{1,4}\b/);
  });

  it('netlify.toml carries the same CSP as _headers', () => {
    expect(read('netlify.toml')).toContain(csp);
  });

  it('index.html has no inline script, inline style or style attribute', () => {
    const html = read('index.html');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/<style/);
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/\son\w+=/);
  });
});
