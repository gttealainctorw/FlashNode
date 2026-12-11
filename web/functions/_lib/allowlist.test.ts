import { describe, expect, it } from 'vitest';
import { checkProxyTarget, checkRedirectTarget, checkRelayTarget, isAllowedOrigin, parseSafeHttpsUrl } from './allowlist';

const okProxy = (u: string) => checkProxyTarget(u).ok;

describe('checkProxyTarget: accepted shapes', () => {
  it.each([
    'https://github.com/espressif/arduino-esp32/releases/download/3.0.0/esp32-3.0.0.zip',
    'https://github.com/o/r/releases/download/v1.2.3/firmware-esp32s3.bin',
    'https://github.com/o/r/releases/download/v1/firmware%20(1).bin',
    'https://codeload.github.com/o/r/zip/refs/heads/main',
    'https://codeload.github.com/o/r/legacy.zip/refs/tags/v1.0',
    'https://codeload.github.com/o/r/zip/main',
    'https://someuser.github.io/project/manifest.json',
    'https://someuser.github.io/',
    'https://micropython.org/pi/v2/index.json',
    'https://micropython.org/pi/v2/package/py/umqtt.simple/latest.json',
    'https://micropython.org/resources/firmware/ESP32_GENERIC_S3-20241025-v1.24.0.bin',
  ])('allows %s', (u) => {
    expect(okProxy(u)).toBe(true);
  });
});

describe('checkProxyTarget: bypass attempts', () => {
  it.each([
    ['userinfo trick', 'https://github.com@evil.com/o/r/releases/download/v1/a.bin'],
    ['userinfo with allowed host last', 'https://evil.com@github.com/o/r/releases/download/v1/a.bin'],
    ['userinfo with password', 'https://user:pw@github.com/o/r/releases/download/v1/a.bin'],
    ['plain http', 'http://github.com/o/r/releases/download/v1/a.bin'],
    ['explicit port', 'https://github.com:8443/o/r/releases/download/v1/a.bin'],
    ['redundant :443 on a foreign host', 'https://evil.com:443/o/r/releases/download/v1/a.bin'],
    ['lookalike host suffix', 'https://github.com.evil.com/o/r/releases/download/v1/a.bin'],
    ['lookalike host prefix', 'https://evilgithub.com/o/r/releases/download/v1/a.bin'],
    ['dash host', 'https://github.com-evil.net/o/r/releases/download/v1/a.bin'],
    ['uppercase path traversal', 'https://github.com/o/r/releases/download/v1/../../../../etc/passwd'],
    ['encoded slash', 'https://github.com/o/r%2Freleases/download/v1/a.bin'],
    ['encoded dot dot', 'https://github.com/o/r/releases/download/%2e%2e/a.bin'],
    ['double encoded', 'https://github.com/o/r/releases/download/v1/a%252f.bin'],
    ['encoded backslash', 'https://github.com/o/r/releases/download/v1/a%5cb.bin'],
    ['backslash', 'https://github.com\\o/r/releases/download/v1/a.bin'],
    ['IPv4 literal', 'https://140.82.112.3/o/r/releases/download/v1/a.bin'],
    ['IPv4 decimal', 'https://2130706433/o/r/releases/download/v1/a.bin'],
    ['IPv4 hex', 'https://0x7f000001/o/r/releases/download/v1/a.bin'],
    ['IPv6 literal', 'https://[::1]/o/r/releases/download/v1/a.bin'],
    ['localhost', 'https://localhost/o/r/releases/download/v1/a.bin'],
    ['wrong github path (raw API)', 'https://github.com/o/r/archive/refs/heads/main.zip'],
    ['github login page', 'https://github.com/login'],
    ['github repo root', 'https://github.com/o/r'],
    ['release page not download', 'https://github.com/o/r/releases/tag/v1'],
    ['too many segments', 'https://github.com/o/r/releases/download/v1/sub/a.bin'],
    ['api host', 'https://api.github.com/repos/o/r'],
    ['raw host (direct, not proxied)', 'https://raw.githubusercontent.com/o/r/main/a.bin'],
    ['objects host as first hop', 'https://objects.githubusercontent.com/github-production-release-asset/1/2'],
    ['nested github.io', 'https://a.b.github.io/x'],
    ['bare github.io', 'https://github.io/x'],
    ['github.io lookalike', 'https://x.github.io.evil.com/x'],
    ['micropython other path', 'https://micropython.org/download/ESP32/'],
    ['micropython prefix trick', 'https://micropython.org/pi/v2evil/x'],
    ['micropython subdomain', 'https://docs.micropython.org/pi/v2/x'],
    ['codeload wrong verb', 'https://codeload.github.com/o/r/tar.gz/main'],
    ['codeload too short', 'https://codeload.github.com/o/r/zip'],
    ['empty segment', 'https://github.com/o//releases/download/v1/a.bin'],
    ['space', 'https://github.com/o/r/releases/download/v1/a b.bin'],
    ['newline', 'https://github.com/o/r/releases/download/v1/a.bin\n'],
    ['unicode host', 'https://gіthub.com/o/r/releases/download/v1/a.bin'],
    ['trailing dot host', 'https://github.com./o/r/releases/download/v1/a.bin'],
    ['file scheme', 'file:///etc/passwd'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['data scheme', 'data:text/plain,hi'],
    ['empty', ''],
    ['relative', '/o/r/releases/download/v1/a.bin'],
    ['protocol relative', '//github.com/o/r/releases/download/v1/a.bin'],
    ['owner with dots', 'https://github.com/o.o/r/releases/download/v1/a.bin'],
    ['dot segment mid path in github.io', 'https://x.github.io/a/../b'],
  ])('rejects %s', (_name, u) => {
    expect(okProxy(u)).toBe(false);
  });

  it('rejects very long URLs', () => {
    expect(okProxy('https://x.github.io/' + 'a'.repeat(3000))).toBe(false);
  });
});

describe('checkRedirectTarget', () => {
  it.each([
    'https://release-assets.githubusercontent.com/github-production-release-asset/123/abc?sp=r&sig=zzz',
    'https://objects.githubusercontent.com/github-production-release-asset-2e65be/1/2?X-Amz-Signature=abc',
    'https://codeload.github.com/o/r/zip/refs/heads/main',
    'https://github.com/newowner/newrepo/releases/download/v1/a.bin',
  ])('allows %s', (u) => {
    expect(checkRedirectTarget(u).ok).toBe(true);
  });
  it.each([
    'https://evil.com/a',
    'http://objects.githubusercontent.com/a',
    'https://objects.githubusercontent.com.evil.com/a',
    'https://169.254.169.254/latest/meta-data',
    'https://github.com/login',
    'https://user@objects.githubusercontent.com/a',
    'https://objects.githubusercontent.com:444/a',
    'https://raw.githubusercontent.com/o/r/main/a',
  ])('rejects %s', (u) => {
    expect(checkRedirectTarget(u).ok).toBe(false);
  });
});

describe('checkRelayTarget', () => {
  it('accepts the Z.ai chat endpoint', () => {
    expect(checkRelayTarget('https://api.z.ai/api/paas/v4/chat/completions').ok).toBe(true);
  });
  it.each([
    'https://api.z.ai/api/paas/v4/',
    'https://api.z.ai/api/paas/v3/chat/completions',
    'https://api.z.ai/api/paas/v4/../../admin',
    'https://api.z.ai/api/paas/v4/%2e%2e/admin',
    'https://api.z.ai/api/paas/v4%2fchat',
    'https://api.z.ai/other',
    'https://api.z.ai.evil.com/api/paas/v4/chat/completions',
    'https://evil.com/api/paas/v4/chat/completions',
    'https://api.z.ai@evil.com/api/paas/v4/chat/completions',
    'http://api.z.ai/api/paas/v4/chat/completions',
    'https://api.z.ai:8443/api/paas/v4/chat/completions',
    'https://api.openai.com/v1/chat/completions',
    'https://127.0.0.1/api/paas/v4/chat',
    'https://z.ai/api/paas/v4/chat/completions',
  ])('rejects %s', (u) => {
    expect(checkRelayTarget(u).ok).toBe(false);
  });
  it('supports adding more hosts through one constant', () => {
    const rules = [{ host: 'api.example.cn', pathPrefix: '/v1/' }];
    expect(checkRelayTarget('https://api.example.cn/v1/chat', rules).ok).toBe(true);
    expect(checkRelayTarget('https://api.z.ai/api/paas/v4/chat', rules).ok).toBe(false);
  });
});

describe('isAllowedOrigin', () => {
  const req = 'https://flashnode.pages.dev/api/proxy?url=x';
  it('accepts own origin, previews and dev servers', () => {
    expect(isAllowedOrigin('https://flashnode.pages.dev', req)).toBe(true);
    expect(isAllowedOrigin('https://abc123.flashnode.pages.dev', req)).toBe(true);
    expect(isAllowedOrigin('https://my-branch.flashnode.pages.dev', req)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', req)).toBe(true);
    expect(isAllowedOrigin('http://localhost:4173', req)).toBe(true);
    expect(isAllowedOrigin('https://example.org', 'https://example.org/api/proxy')).toBe(true);
  });
  it('rejects everything else', () => {
    for (const o of [
      null,
      undefined,
      '',
      'null',
      'https://evil.com',
      'https://flashnode.pages.dev.evil.com',
      'https://evilflashnode.pages.dev',
      'https://a.b.evil.flashnode.pages.dev.attacker.net',
      'http://flashnode.pages.dev',
      'http://localhost:3000',
      'http://localhost',
      'https://localhost:5173',
      'https://flashnode.pages.dev/',
    ]) {
      expect(isAllowedOrigin(o, req), String(o)).toBe(false);
    }
  });
});

describe('parseSafeHttpsUrl', () => {
  it('returns the parsed URL', () => {
    const r = parseSafeHttpsUrl('https://github.com/a/b');
    expect(r.ok && r.url.hostname).toBe('github.com');
  });
});

describe('query strings (signed GitHub asset redirects)', () => {
  // Shape of a real 302 from github.com/<o>/<r>/releases/download/... (December 2026): encoded `/`, `:`, `=`, `;`
  // and `%20` live in the query, which only GitHub's storage reads.
  const signed =
    'https://release-assets.githubusercontent.com/github-production-release-asset/80286288/2bdd8c91-9d5e-4e4a-b386-4f3a2b772448' +
    '?sp=r&sv=2018-11-09&sr=b&spr=https&se=2026-12-11T14%3A25%3A45Z&rscd=attachment%3B+filename%3Dtasmota32s3.factory.bin' +
    '&rsct=application%2Foctet-stream&sig=2HzEpWcw5GzO4qPH5ywsZYok2eWVbENkztdGfXyrLv8%3D' +
    '&response-content-disposition=attachment%3B%20filename%3Dtasmota32s3.factory.bin&response-content-type=application%2Foctet-stream';

  it('accepts a signed redirect whose query is percent-encoded', () => {
    expect(checkRedirectTarget(signed).ok).toBe(true);
  });
  it('still rejects encoded separators and dot segments in the path', () => {
    expect(checkRedirectTarget('https://release-assets.githubusercontent.com/a%2F..%2Fb?x=1').ok).toBe(false);
    expect(checkRedirectTarget('https://release-assets.githubusercontent.com/a/../b?x=%2F').ok).toBe(false);
    expect(checkProxyTarget('https://github.com/o/r/releases/download/v1/a%2Fb.bin?x=1').ok).toBe(false);
  });
  it('does not let a query change the host or the path rules', () => {
    expect(checkProxyTarget('https://evil.example.com/?u=https%3A%2F%2Fgithub.com%2Fo%2Fr').ok).toBe(false);
    expect(checkProxyTarget('https://github.com/o/r?next=%2Freleases%2Fdownload%2Fv1%2Fa.bin').ok).toBe(false);
    expect(checkProxyTarget('https://github.com/o/r/releases/download/v1/a.bin?x=%2F..%2F').ok).toBe(true);
  });
});
