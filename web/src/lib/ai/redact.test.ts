import { describe, expect, it } from 'vitest';
import { Redactor, fieldPlaceholder, findPlaceholders, looksSecretName, placeholderName, secretsFromConfig } from './redact';

// Fake credentials, assembled at runtime so no token-shaped literal sits in the source (secret scanners flag those).
const fake = (...parts: string[]): string => parts.join('');
const GH = fake('ghp_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8');
const GHPAT = fake('github_pat_', '11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz0123456789ABCDEFGHIJ');
const SK = fake('sk-ant-', 'api03-', 'abcdefghijklmnopqrstuvwxyz0123456789');
const AIZA = fake('AI', 'za', 'SyA1234567890abcdefghijklmnopqrstuv');
const SLACK = fake('xo', 'xb-', '1234567890-abcdefghijkl');
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r';

describe('Redactor: user secrets', () => {
  it('replaces a user-entered Wi-Fi password and restores it', () => {
    const r = new Redactor([{ name: 'WIFI_PASSWORD', value: 'hunter2-Wifi!' }]);
    const out = r.redact('connect("Casa", "hunter2-Wifi!") # hunter2-Wifi!');
    expect(out).not.toContain('hunter2');
    expect(out).toBe('connect("Casa", "{{WIFI_PASSWORD}}") # {{WIFI_PASSWORD}}');
    expect(r.restore(out)).toBe('connect("Casa", "hunter2-Wifi!") # hunter2-Wifi!');
  });

  it('handles JSON-escaped and URL-encoded spellings with their own placeholders', () => {
    const secret = 'pa"ss w/ord';
    const r = new Redactor([{ name: 'pw', value: secret }]);
    const src = `{"password": "${JSON.stringify(secret).slice(1, -1)}"} url=?p=${encodeURIComponent(secret)} raw=${secret}`;
    const out = r.redact(src);
    expect(out).not.toContain('pa"ss');
    expect(out).not.toContain('pa\\"ss');
    expect(out).not.toContain(encodeURIComponent(secret));
    expect(r.restore(out)).toBe(src);
    expect(r.findLeaks(out)).toEqual([]);
  });

  it('works with Unicode secrets and surrounding text', () => {
    const secret = 'contraseña-ñandú-🔐-密码';
    const r = new Redactor([{ name: 'clave wifi', value: secret }]);
    const out = r.redact(`SSID="Mi Casa 🏠" PASS="${secret}" fin`);
    expect(out).not.toContain('ñandú');
    expect(out).not.toContain('密码');
    expect(out).toContain('Mi Casa 🏠');
    expect(out).toContain('{{CLAVE_WIFI}}');
    expect(r.restore(out)).toBe(`SSID="Mi Casa 🏠" PASS="${secret}" fin`);
  });

  it('only matches short secrets (PIN) as whole tokens', () => {
    const r = new Redactor([{ name: 'PIN', value: '123' }], { patterns: false });
    expect(r.redact('x = 1234; y = 123; z = a123b; "123"')).toBe('x = 1234; y = {{PIN}}; z = a123b; "{{PIN}}"');
  });

  it('ignores empty secrets and deduplicates names', () => {
    const r = new Redactor([
      { name: 'TOKEN', value: '' },
      { name: 'TOKEN', value: 'first-secret-value' },
      { name: 'TOKEN', value: 'second-secret-value' },
    ]);
    const out = r.redact('a first-secret-value b second-secret-value');
    expect(out).toBe('a {{TOKEN}} b {{TOKEN_2}}');
    expect(r.restore(out)).toBe('a first-secret-value b second-secret-value');
  });

  it('never re-expands restored values (single pass)', () => {
    const r = new Redactor([{ name: 'A', value: 'value-{{B}}-value' }, { name: 'B', value: 'bbbbbbbb' }]);
    expect(r.restore('{{A}}')).toBe('value-{{B}}-value');
  });

  it('leaves unknown placeholders alone and reports them', () => {
    const r = new Redactor([{ name: 'A', value: 'secret-a-value' }]);
    expect(r.restore('x {{NOPE}} y')).toBe('x {{NOPE}} y');
    expect(r.unknownPlaceholders('{{A}} {{NOPE}}', ['WIFI_SSID'])).toEqual(['{{NOPE}}']);
    expect(r.unknownPlaceholders('{{WIFI_SSID}}', ['WIFI_SSID'])).toEqual([]);
  });
});

describe('Redactor: known secret patterns', () => {
  const r = () => new Redactor();

  it.each([
    ['GitHub classic token', GH],
    ['GitHub fine-grained token', GHPAT],
    ['Anthropic-style key', SK],
    ['Google key', AIZA],
    ['Slack token', SLACK],
    ['JWT', JWT],
    ['AWS access key', fake('AKIA', 'IOSFODNN7EXAMPLE')],
    ['Groq key', 'gsk_' + 'a'.repeat(30)],
    ['OpenRouter key', 'sk-or-v1-' + 'ab12'.repeat(10)],
  ])('hides %s', (_name, secret) => {
    const x = r();
    const out = x.redact(`const key = process.env.X || "${secret}"; // use ${secret} here`);
    expect(out).not.toContain(secret);
    expect(out.match(/\{\{[A-Z_0-9]+\}\}/g)?.length).toBeGreaterThanOrEqual(1);
    expect(x.restore(out)).toBe(`const key = process.env.X || "${secret}"; // use ${secret} here`);
  });

  it('gives the same value the same placeholder and different values different ones', () => {
    const x = r();
    const out = x.redact(`${GH} ${GH} ${SK}`);
    const [a, b, c] = out.split(' ');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('hides password-style assignments in several languages', () => {
    const x = r();
    const src = [
      'const char* password = "s3cr3t-pass";',
      "wifi_password = 'otra clave 123'",
      '{"api_key": "abc123def456", "mqtt_token": "tok-999"}',
      '#define WIFI_PASSWORD "defineSecret"',
      'PASSWORD=envsecret123',
      'export API_TOKEN=envtoken456',
      '  password: yamlsecret789',
      'WiFi.begin("MiRed", "begin-pass-1");',
      "sta.connect('MiRed', 'mp-pass-2')",
      'client = mqtt://user:urlpass@broker.local:1883',
      'auth: Bearer abcdefghijklmnopqrstuvwxyz012345',
    ].join('\n');
    const out = x.redact(src);
    for (const leaked of ['s3cr3t-pass', 'otra clave 123', 'abc123def456', 'tok-999', 'defineSecret', 'envsecret123', 'envtoken456', 'yamlsecret789', 'begin-pass-1', 'mp-pass-2', 'urlpass', 'abcdefghijklmnopqrstuvwxyz012345']) {
      expect(out, leaked).not.toContain(leaked);
    }
    // Non-secret parts survive so the model still understands the code.
    expect(out).toContain('WiFi.begin("MiRed", "{{WIFI_PASSWORD_1}}")');
    expect(out).toContain('mqtt://user:{{PASSWORD_');
    expect(x.restore(out)).toBe(src);
  });

  it('hides a PEM private key block', () => {
    const pem = fake('-----BEGIN ', 'PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\nabcdef\n-----END ', 'PRIVATE KEY-----');
    const x = r();
    const out = x.redact(`key = """${pem}"""`);
    expect(out).toBe('key = """{{PRIVATE_KEY_1}}"""');
    expect(x.restore(out)).toContain(pem);
  });

  it('does not touch ordinary code, SSIDs, ports or already redacted values', () => {
    const x = r();
    const code = 'import network\nwlan = network.WLAN(network.STA_IF)\nssid = "MiRed"\nport = 8883\npassword = "{{WIFI_PASSWORD}}"\nprint("token ok")';
    expect(x.redact(code)).toBe(code);
  });

  it('handles overlapping detections without leaving fragments', () => {
    // password assignment whose value is itself a GitHub token, plus the user also registered it.
    const x = new Redactor([{ name: 'GH_TOKEN', value: GH }]);
    const src = `token = "${GH}"\nurl = "https://x:${GH}@github.com/a/b"`;
    const out = x.redact(src);
    expect(out).not.toContain('ghp_');
    expect(out).not.toContain(GH.slice(8, 20));
    expect(x.restore(out)).toBe(src);
  });

  it('merges partially overlapping secrets into one placeholder', () => {
    // user secret overlaps the tail of a JWT-looking token
    const tail = JWT.slice(-12) + 'EXTRA12';
    const x = new Redactor([{ name: 'SUFFIX', value: tail }]);
    const src = `x ${JWT}EXTRA12 y`;
    const out = x.redact(src);
    expect(out).not.toContain(JWT.slice(-12));
    expect(out.startsWith('x {{')).toBe(true);
    expect(x.restore(out)).toBe(src);
  });

  it('is idempotent on its own output', () => {
    const x = new Redactor([{ name: 'P', value: 'topsecretvalue' }]);
    const once = x.redact(`a topsecretvalue ${GH}`);
    expect(x.redact(once)).toBe(once);
  });

  it('handles empty and huge inputs quickly', () => {
    const x = r();
    expect(x.redact('')).toBe('');
    const big = ('a_b-c.d' + '_').repeat(40000);
    const t = Date.now();
    x.redact(big);
    expect(Date.now() - t).toBeLessThan(3000);
  });

  it('redactDeep / restoreDeep walk nested structures', () => {
    const x = new Redactor([{ name: 'PW', value: 'abcd-1234-secret' }]);
    const red = x.redactDeep({ a: ['abcd-1234-secret', { b: 'x abcd-1234-secret' }], n: 3 });
    expect(JSON.stringify(red)).not.toContain('abcd-1234');
    expect(x.restoreDeep(red)).toEqual({ a: ['abcd-1234-secret', { b: 'x abcd-1234-secret' }], n: 3 });
  });

  it('findLeaks reports surviving literals', () => {
    const x = new Redactor([{ name: 'PW', value: 'abcd-1234-secret' }]);
    expect(x.findLeaks('hello abcd-1234-secret')).toEqual(['{{PW}}']);
    expect(x.findLeaks(x.redact('hello abcd-1234-secret'))).toEqual([]);
  });
});

describe('helpers', () => {
  it('placeholderName normalises', () => {
    expect(placeholderName(' wifi password ')).toBe('WIFI_PASSWORD');
    expect(placeholderName('1abc')).toBe('S_1ABC');
    expect(placeholderName('')).toBe('SECRET');
    expect(fieldPlaceholder('wifi.pass')).toBe('{{WIFI_PASS}}');
  });
  it('findPlaceholders is unique and ordered', () => {
    expect(findPlaceholders('{{A}} {{B}} {{A}} {x}')).toEqual(['{{A}}', '{{B}}']);
  });
  it('secretsFromConfig takes only secret fields with values', () => {
    const fields = [
      { key: 'WIFI_SSID', label: 'SSID', description: '', secret: false, file: 'a' },
      { key: 'WIFI_PASSWORD', label: 'Pass', description: '', secret: true, file: 'a' },
      { key: 'TOKEN', label: 'T', description: '', secret: true, file: 'a' },
    ];
    expect(secretsFromConfig(fields, { WIFI_SSID: 'x', WIFI_PASSWORD: 'p', TOKEN: '' })).toEqual([{ name: 'WIFI_PASSWORD', value: 'p' }]);
  });
  it('looksSecretName', () => {
    expect(looksSecretName('WIFI_PASSWORD')).toBe(true);
    expect(looksSecretName('api-key')).toBe(true);
    expect(looksSecretName('SSID')).toBe(false);
  });
});
