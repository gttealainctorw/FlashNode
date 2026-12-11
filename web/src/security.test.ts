import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectHosts } from './lib/ai/providers';

const root = join(__dirname, '..');
const read = (p: string): string => readFileSync(join(root, p), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|svelte)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}

const rel = (file: string): string => file.slice(root.length + 1).replaceAll('\\', '/');

/** Source areas that talk to third parties on purpose (spec 4.3 / 4.4 / 4.6). Their URLs are checked by `isSafeExternalUrl`. */
const EXTERNAL_AREAS = ['src/lib/ai/', 'src/lib/repo/', 'src/lib/mpy/', 'src/lib/fleet/'];

/** Files that legitimately mention a banned pattern as data, not as executable code. */
const BANNED_ALLOWED: Record<string, RegExp[]> = {
  // A regex used to flag `eval(` in the user's own code (spec 4.4), not a call.
  'src/lib/ai/tasks/common.ts': [/\beval\s*\(/],
  // Standalone 3D playground (three-demo.html); it is not part of the app bundle.
  'src/three/demo.ts': [/\.innerHTML\s*=/],
};

/** `fetch` wrappers that receive an already-validated URL from their caller. */
const FETCH_WRAPPERS = new Set(['src/lib/ai/client.ts', 'src/lib/repo/github.ts', 'src/lib/mpy/packages.ts']);

const PROJECT_URL = 'https://github.com/gttealainctorw/FlashNode';
const DOC_LINKS = /^https:\/\/(?:www\.)?(?:github\.com|docs\.|developers\.|console\.|platform\.|api-docs\.|inference-docs\.|lmstudio\.ai|openrouter\.ai|aistudio\.google\.com|cloud\.|modelstudio\.|www\.alibabacloud\.com|esphome\.github\.io|micropython\.org)/;

function isSafeExternalUrl(url: string): boolean {
  if (url.startsWith('https://')) return true;
  return /^http:\/\/(?:localhost|127\.0\.0\.1)(?::|\/|$)/.test(url);
}

describe('static security checks on the shipped source', () => {
  const files = sourceFiles(join(root, 'src'));
  const all = files.map((f) => [rel(f), readFileSync(f, 'utf8')] as const);

  it('scans the Svelte components too', () => {
    expect(all.filter(([f]) => f.endsWith('.svelte')).length).toBeGreaterThan(20);
  });

  it('never builds HTML from strings or evaluates code', () => {
    const banned = [/\.innerHTML\s*=/, /\.outerHTML\s*=/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function\s*\(/, /setAttribute\(\s*['"]style['"]/, /dangerouslySetInnerHTML/, /\{@html\b/];
    for (const [file, text] of all) {
      for (const re of banned) {
        if (BANNED_ALLOWED[file]?.some((a) => a.source === re.source)) continue;
        expect(text, `${file} matches ${re}`).not.toMatch(re);
      }
    }
  });

  it('has no static inline style attribute in Svelte templates (the CSP forbids them)', () => {
    for (const [file, text] of all) {
      if (!file.endsWith('.svelte')) continue;
      const markup = text.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
      expect(markup, `${file} has a static style="..."`).not.toMatch(/\sstyle="/);
    }
  });

  it('only mentions the project GitHub and the SVG namespace as absolute URLs outside the integration areas', () => {
    for (const [file, text] of all) {
      const external = EXTERNAL_AREAS.some((a) => file.startsWith(a)) || file.startsWith('src/three/');
      for (const m of text.matchAll(/https?:\/\/[A-Za-z0-9][^\s'"`)]*/g)) {
        const url = m[0];
        if (url === 'http://www.w3.org/2000/svg') continue;
        if (external) {
          expect(isSafeExternalUrl(url), `${file}: ${url} must be https (or loopback http)`).toBe(true);
          continue;
        }
        const ok = url.startsWith(PROJECT_URL) || url === 'http://www.w3.org/2000/svg' || DOC_LINKS.test(url);
        expect(ok, `${file}: ${url}`).toBe(true);
      }
    }
  });

  it('only fetches same-origin paths (or goes through a validated wrapper)', () => {
    for (const [file, text] of all) {
      for (const m of text.matchAll(/\bfetch(?:Fn)?\(\s*([^,)]+)/g)) {
        const arg = m[1]!.trim();
        const ok = /^['"`]\//.test(arg) || /^firmwareUrl\(/.test(arg) || arg === 'url' || FETCH_WRAPPERS.has(file);
        expect(ok, `${file}: fetch(${arg})`).toBe(true);
      }
    }
  });

  it('opens external links with rel="noopener noreferrer"', () => {
    for (const [file, text] of all) {
      if (!file.endsWith('.svelte')) continue;
      for (const m of text.matchAll(/<a\b[^>]*\btarget="_blank"[^>]*>/g)) {
        expect(m[0], `${file}: ${m[0]}`).toMatch(/rel="noopener noreferrer"/);
      }
    }
  });
});

describe('headers', () => {
  const headers = read('public/_headers');
  const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)?.[1]?.trim() ?? '';

  it('ships the strict CSP and companion headers', () => {
    for (const d of ["default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:", "connect-src 'self'", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) {
      expect(csp, d).toContain(d);
    }
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    // HSTS already covers the site; upgrading would break the http://localhost Ollama / LM Studio calls.
    expect(csp).not.toContain('upgrade-insecure-requests');
    // The only wildcards: GitHub Pages subdomains and loopback ports (Ollama / LM Studio), spec 7.1.
    const wildcards = csp.match(/[^\s;]*\*[^\s;]*/g) ?? [];
    expect(wildcards.sort()).toEqual(['http://127.0.0.1:*', 'http://localhost:*', 'https://*.github.io']);
    expect(headers).toContain('X-Content-Type-Options: nosniff');
    expect(headers).toContain('Referrer-Policy: no-referrer');
    expect(headers).toContain('Permissions-Policy: serial=(self), usb=(), camera=(), microphone=(), geolocation=()');
    expect(headers).toContain('Cross-Origin-Opener-Policy: same-origin');
    expect(headers).toContain('Strict-Transport-Security: max-age=31536000');
    expect(headers).toMatch(/\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
    expect(headers).toMatch(/\/firmware\/catalog\.json\n\s+Cache-Control: public, max-age=\d{1,4}\b/);
  });

  it('connect-src only adds the spec 7.1 hosts', () => {
    const connect = /connect-src ([^;]+)/.exec(csp)?.[1]?.split(/\s+/) ?? [];
    const allowed = new Set([
      "'self'",
      'https://api.github.com',
      'https://raw.githubusercontent.com',
      'https://*.github.io',
      'https://api.anthropic.com',
      'https://generativelanguage.googleapis.com',
      'https://api.groq.com',
      'https://openrouter.ai',
      'https://api.deepseek.com',
      'https://dashscope-intl.aliyuncs.com',
      'https://api.siliconflow.com',
      'https://api.mistral.ai',
      'https://api.cerebras.ai',
      'http://localhost:*',
      'http://127.0.0.1:*',
    ]);
    for (const src of connect) expect(allowed.has(src), `unexpected connect-src ${src}`).toBe(true);
    expect(connect.every((c) => !/^https?:\/\/\*$/.test(c))).toBe(true);
  });

  it('connect-src lists every direct AI provider origin and none of the relay-only ones', () => {
    const connect = /connect-src ([^;]+)/.exec(csp)?.[1]?.split(/\s+/) ?? [];
    const { direct, relay } = connectHosts();
    expect(direct.length).toBeGreaterThan(0);
    for (const origin of direct) expect(connect, `direct provider ${origin} missing from connect-src`).toContain(origin);
    expect(relay.length).toBeGreaterThan(0);
    for (const origin of relay) expect(connect, `relay-only host ${origin} must go through /api/ai/relay`).not.toContain(origin);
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
