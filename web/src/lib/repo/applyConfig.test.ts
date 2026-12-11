import { describe, expect, it } from 'vitest';
import { applyConfigToText, fillPlaceholders, isSafeConfigValue, materializeUploads, rewriteAssignment, type ConfigTarget } from './applyConfig';
import { detectConfigFields } from './micropython';
import { binFile, file } from './testFixtures';

const field = (over: Partial<ConfigTarget>): ConfigTarget => ({ key: 'K', label: 'K', description: '', secret: false, file: 'config.py', ...over });

describe('rewriteAssignment', () => {
  it('python keeps quotes, indentation of the value and the trailing comment', () => {
    const f = field({ symbol: 'WIFI_SSID', style: 'python' });
    expect(rewriteAssignment('WIFI_SSID = "old"  # red', f, 'Taller')).toBe('WIFI_SSID = "Taller"  # red');
    expect(rewriteAssignment("WIFI_SSID = 'old'", f, 'Taller')).toBe("WIFI_SSID = 'Taller'");
  });
  it('escapes quotes and backslashes', () => {
    const f = field({ symbol: 'PASS', style: 'python' });
    expect(rewriteAssignment('PASS = "x"', f, 'a"b\\c')).toBe('PASS = "a\\"b\\\\c"');
    expect(rewriteAssignment("PASS = 'x'", f, "it's")).toBe("PASS = 'it\\'s'");
  });
  it('numbers stay numbers when the value is numeric', () => {
    const f = field({ symbol: 'MQTT_PORT', style: 'python' });
    expect(rewriteAssignment('MQTT_PORT = 1883', f, '8883')).toBe('MQTT_PORT = 8883');
    expect(rewriteAssignment('MQTT_PORT = 1883', f, 'abc')).toBe('MQTT_PORT = "abc"');
  });
  it('define, c-const, json, toml, dict', () => {
    expect(rewriteAssignment('#define WIFI_PASS "old" // x', field({ symbol: 'WIFI_PASS', style: 'define' }), 'p"w')).toBe('#define WIFI_PASS "p\\"w" // x');
    expect(rewriteAssignment('const char* ssid = "old";', field({ symbol: 'ssid', style: 'c-const' }), 'Aula')).toBe('const char* ssid = "Aula";');
    expect(rewriteAssignment('  "ssid": "old",', field({ symbol: 'ssid', style: 'json' }), 'Aula')).toBe('  "ssid": "Aula",');
    expect(rewriteAssignment('CIRCUITPY_WIFI_SSID = "old"', field({ symbol: 'WIFI_SSID', style: 'toml' }), 'Aula')).toBe('CIRCUITPY_WIFI_SSID = "Aula"');
    expect(rewriteAssignment('cfg = {"ssid": "old", "x": 1}', field({ symbol: 'ssid', style: 'dict' }), 'Aula')).toBe('cfg = {"ssid": "Aula", "x": 1}');
  });
  it('refuses lines that changed or unsafe values', () => {
    const f = field({ symbol: 'WIFI_SSID', style: 'python' });
    expect(rewriteAssignment('OTHER = "x"', f, 'a')).toBeUndefined();
    expect(rewriteAssignment('WIFI_SSID = "x"', f, 'a\nb = 1')).toBeUndefined();
    expect(rewriteAssignment('WIFI_SSID = "x"', field({}), 'a')).toBeUndefined();
  });
});

describe('placeholders', () => {
  it('fills plain, JSON and URL variants and reports unresolved keys', () => {
    const r = fillPlaceholders('a={{WIFI_PASSWORD}} b="{{WIFI_PASSWORD__JSON}}" c={{WIFI_PASSWORD__URL}} d={{OTHER}}', { WIFI_PASSWORD: 'p"w d' });
    expect(r.text).toBe('a=p"w d b="p\\"w d" c=p%22w%20d d={{OTHER}}');
    expect(r.applied).toEqual(['WIFI_PASSWORD']);
    expect(r.unresolved).toEqual(['OTHER']);
  });
  it('an empty or multi-line value counts as not provided', () => {
    expect(fillPlaceholders('{{A}} {{B}}', { A: '', B: 'x\ny' }).unresolved.sort()).toEqual(['A', 'B']);
    expect(isSafeConfigValue('ok')).toBe(true);
    expect(isSafeConfigValue('a\nb')).toBe(false);
  });
});

describe('applyConfigToText + detected fields', () => {
  const src = 'import network\nWIFI_SSID = "TuRed"\nWIFI_PASSWORD = "cambiame"\nMQTT_PORT = 1883\n';
  const fields = detectConfigFields([file('config.py', src)]);
  it('rewrites each detected line only', () => {
    const r = applyConfigToText('config.py', src, fields, { WIFI_SSID: 'Taller', WIFI_PASSWORD: 'secreto' });
    expect(r.text).toBe('import network\nWIFI_SSID = "Taller"\nWIFI_PASSWORD = "secreto"\nMQTT_PORT = 1883\n');
    expect([...r.applied].sort()).toEqual(['WIFI_PASSWORD', 'WIFI_SSID']);
  });
  it('leaves everything alone without values', () => {
    expect(applyConfigToText('config.py', src, fields, {}).text).toBe(src);
  });
  it('keeps CRLF line endings', () => {
    const crlf = src.replace(/\n/g, '\r\n');
    const f2 = detectConfigFields([file('config.py', crlf)]);
    expect(applyConfigToText('config.py', crlf, f2, { WIFI_SSID: 'X' }).text).toBe(crlf.replace('TuRed', 'X'));
  });
  it('ignores fields of other files', () => {
    expect(applyConfigToText('other.py', src, fields, { WIFI_SSID: 'X' }).text).toBe(src);
  });
});

describe('materializeUploads', () => {
  it('substitutes text, passes binary through and reports leftovers', async () => {
    const out = await materializeUploads(
      [
        { devicePath: '/main.py', file: file('main.py', 'print("{{GREETING}}", "{{TOKEN}}")') },
        { devicePath: '/logo.bin', file: binFile('logo.bin', new Uint8Array([1, 2, 3])) },
      ],
      [],
      { GREETING: 'hola' },
    );
    expect(new TextDecoder().decode(out.files[0]!.bytes)).toBe('print("hola", "{{TOKEN}}")');
    expect([...out.files[1]!.bytes]).toEqual([1, 2, 3]);
    expect(out.applied).toEqual(['GREETING']);
    expect(out.unresolved).toEqual(['TOKEN']);
  });
});
