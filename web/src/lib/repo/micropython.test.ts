import { describe, expect, it } from 'vitest';
import { detectConfigFields, detectPinUses, planUploads } from './micropython';
import { file, snap } from './testFixtures';

const paths = (p: ReturnType<typeof planUploads>) => p.uploads.map((u) => u.devicePath);

describe('planUploads', () => {
  it('uploads code, lib and small data files; skips docs, tests, examples and CI', () => {
    const s = snap([
      file('main.py', 'import machine'),
      file('boot.py', 'x=1'),
      file('lib/umqtt/simple.py', 'x'),
      file('lib/driver.mpy', 'x'),
      file('www/index.html', '<html>'),
      file('www/app.css', 'a{}'),
      file('config.json', '{}'),
      file('data/readings.csv', 'a,b'),
      file('README.md', '# x'),
      file('LICENSE', 'MIT'),
      file('.github/workflows/ci.yml', 'on: push'),
      file('tests/test_a.py', 'x'),
      file('test_main.py', 'x'),
      file('docs/guide.txt', 'x'),
      file('examples/blink.py', 'x'),
      file('requirements.txt', 'x'),
      file('setup.py', 'x'),
      file('logo.png', 'png'),
      file('.gitignore', '*'),
    ]);
    const p = planUploads(s, 'micropython');
    expect(p.mode).toBe('app');
    expect(paths(p)).toEqual(['/boot.py', '/config.json', '/data/readings.csv', '/lib/driver.mpy', '/lib/umqtt/simple.py', '/main.py', '/www/app.css', '/www/index.html']);
    expect(p.entry).toBe('/main.py');
    expect(p.skipped.map((x) => x.path)).toContain('README.md');
    expect(p.skipped.find((x) => x.path === 'examples/blink.py')!.reason).toBe('docs_or_tests');
  });

  it('maps a nested project root to device paths', () => {
    const s = snap([file('esp/main.py', 'x'), file('esp/lib/a.py', 'x'), file('other/readme.txt', 'x'), file('tool.py', 'x')]);
    const p = planUploads(s, 'micropython');
    expect(p.root).toBe('esp');
    expect(paths(p)).toEqual(['/lib/a.py', '/main.py']);
    expect(p.skipped.some((x) => x.reason === 'outside_root')).toBe(true);
  });

  it('CircuitPython: code.py is the entry, settings.toml goes along', () => {
    const p = planUploads(snap([file('code.py', 'import board'), file('settings.toml', 'WIFI_SSID="x"'), file('lib/a.mpy', 'x')]), 'circuitpython');
    expect(p.entry).toBe('/code.py');
    expect(paths(p)).toEqual(['/code.py', '/lib/a.mpy', '/settings.toml']);
  });

  it('caps sizes: big files skipped, total budget enforced with a note', () => {
    const big = { ...file('big.py', 'x'), size: 600 * 1024 };
    const files = [file('main.py', 'x'), big];
    for (let i = 0; i < 6; i++) files.push({ ...file(`lib/m${i}.py`, 'x'), size: 400 * 1024 });
    const p = planUploads(snap(files), 'micropython');
    expect(p.skipped.find((x) => x.path === 'big.py')!.reason).toBe('too_large');
    expect(p.totalBytes).toBeLessThanOrEqual(2 * 1024 * 1024);
    expect(p.skipped.some((x) => x.reason === 'over_budget')).toBe(true);
    expect(p.notes.map((n) => n.code)).toContain('upload_over_budget');
  });

  it('library repos go to /lib and expose examples as entry candidates', () => {
    const s = snap([
      file('ssd1306.py', 'class SSD1306: pass'),
      file('setup.py', 'x'),
      file('examples/demo.py', 'import ssd1306'),
      file('mylib/__init__.py', ''),
      file('mylib/core.py', 'x'),
      file('misc/helper.py', 'x'),
    ]);
    const p = planUploads(s, 'micropython');
    expect(p.mode).toBe('library');
    expect(paths(p)).toEqual(['/lib/mylib/__init__.py', '/lib/mylib/core.py', '/lib/ssd1306.py']);
    expect(p.entry).toBeUndefined();
    expect(p.entryCandidates).toEqual(['examples/demo.py']);
    expect(p.notes.map((n) => n.code)).toContain('library_no_entry');
  });
});

describe('detectConfigFields', () => {
  it('finds Wi-Fi/MQTT constants in Python, marks secrets and drops secret defaults', () => {
    const f = file('config.py', ['WIFI_SSID = "HomeNet"', 'WIFI_PASSWORD = "hunter2"', 'MQTT_BROKER = "192.168.1.5"', 'MQTT_PORT = 1883', 'API_KEY = "abc123"', 'LED_PIN = 2', 'BLINK_MS = 500', '# TOKEN = "commented"', 'DEVICE_NAME = "x"'].join('\n'));
    const fields = detectConfigFields([f]);
    const byKey = Object.fromEntries(fields.map((x) => [x.key, x]));
    expect(Object.keys(byKey)).toEqual(['WIFI_SSID', 'WIFI_PASSWORD', 'MQTT_BROKER', 'MQTT_PORT', 'API_KEY']);
    expect(byKey['WIFI_SSID']).toMatchObject({ secret: false, default: 'HomeNet', file: 'config.py', line: 1 });
    expect(byKey['WIFI_PASSWORD']).toMatchObject({ secret: true });
    expect(byKey['WIFI_PASSWORD']!.default).toBeUndefined();
    expect(byKey['API_KEY']!.default).toBeUndefined();
    expect(byKey['MQTT_PORT']).toMatchObject({ default: '1883', pattern: '^\\d{1,5}$' });
    expect(JSON.stringify(fields)).not.toContain('hunter2');
    expect(JSON.stringify(fields)).not.toContain('abc123');
  });

  it('ignores placeholder defaults', () => {
    const fields = detectConfigFields([file('secrets.py', 'SSID = "YOUR_SSID"\nPASSWORD = "your password"\nBROKER = "<broker>"\nHOST = ""')]);
    expect(fields.map((f) => [f.key, f.default])).toEqual([
      ['SSID', undefined],
      ['PASSWORD', undefined],
      ['BROKER', undefined],
      ['HOST', undefined],
    ]);
  });

  it('CircuitPython secrets dicts, settings.toml and JSON configs', () => {
    const secrets = file('secrets.py', "secrets = {\n    'ssid': 'MyNet',\n    'password': 'pw',\n    'aio_username': 'me',\n    'aio_key': 'k',\n    'timezone': 'America/Mexico_City',\n}");
    const toml = file('settings.toml', 'CIRCUITPY_WIFI_SSID = "x"\nCIRCUITPY_WIFI_PASSWORD = "y"\nOTHER = 1');
    const json = file('config.json', '{\n  "ssid": "n",\n  "password": "p",\n  "interval": 5\n}');
    const keys = (fs: ReturnType<typeof detectConfigFields>) => fs.map((f) => [f.key, f.secret]);
    expect(keys(detectConfigFields([secrets]))).toEqual([['SSID', false], ['PASSWORD', true], ['AIO_USERNAME', false], ['AIO_KEY', true], ['TIMEZONE', false]]);
    expect(keys(detectConfigFields([toml]))).toEqual([['WIFI_SSID', false], ['WIFI_PASSWORD', true]]);
    expect(keys(detectConfigFields([json]))).toEqual([['SSID', false], ['PASSWORD', true]]);
  });

  it('Arduino #define and const char* credentials', () => {
    const h = file('config.h', '#define WIFI_SSID "Net"\n#define WIFI_PASS "pw"\n#define MQTT_PORT 1883\n#define LED_PIN 2\n// #define OLD_TOKEN "x"');
    const ino = file('a.ino', 'const char* ssid = "Net2";\nconst char *password = "pw2";\nString apiKey = "k";\nchar token[] = "t";');
    const f1 = detectConfigFields([h]);
    expect(f1.map((f) => [f.key, f.secret, f.style])).toEqual([
      ['WIFI_SSID', false, 'define'],
      ['WIFI_PASS', true, 'define'],
      ['MQTT_PORT', false, 'define'],
    ]);
    const f2 = detectConfigFields([ino]);
    expect(f2.map((f) => [f.key, f.secret, f.style])).toEqual([
      ['SSID', false, 'c-const'],
      ['PASSWORD', true, 'c-const'],
      ['APIKEY', true, 'c-const'],
      ['TOKEN', true, 'c-const'],
    ]);
  });

  it('dedupes keys across files and writes the description in the requested language', () => {
    const fs = detectConfigFields([file('a.py', 'SSID = "a"'), file('config.py', 'SSID = "b"')], 'en');
    expect(fs).toHaveLength(1);
    expect(fs[0]!.description).toBe('Defined in a.py:1');
  });
});

describe('detectPinUses', () => {
  it('MicroPython Pin() forms with purpose and line numbers', () => {
    const f = file(
      'main.py',
      [
        'from machine import Pin, I2C, ADC',
        'led = Pin(2, Pin.OUT)',
        'i2c = I2C(0, scl=Pin(22), sda=Pin(21))',
        'adc = ADC(Pin(34))',
        'btn = machine.Pin(0, machine.Pin.IN, machine.Pin.PULL_UP)',
        'RELAY_PIN = 26',
        '# led2 = Pin(5)',
        'x = Pin("LED")',
        'big = Pin(99)',
      ].join('\n'),
    );
    const pins = detectPinUses([f]);
    expect(pins.map((p) => [p.gpio, p.line, p.purpose])).toEqual([
      [2, 2, 'led'],
      [22, 3, 'scl'],
      [21, 3, 'sda'],
      [34, 4, undefined],
      [0, 5, 'btn'],
      [26, 6, 'relay_pin'],
    ]);
  });

  it('Arduino/C forms', () => {
    const f = file(
      'a.ino',
      [
        '#define LED_PIN 48',
        '#define SDA_PIN GPIO_NUM_8',
        'const int buttonPin = 0;',
        'int counter = 3;',
        'void setup() {',
        '  pinMode(2, OUTPUT);',
        '  digitalWrite(2, HIGH);',
        '  Wire.begin(8, 9);',
        '  SPI.begin(12, 13, 11, 10);',
        '  Serial1.begin(9600, SERIAL_8N1, 16, 17);',
        '  // pinMode(30, OUTPUT);',
        '  /* pinMode(31, OUTPUT); */',
        '}',
        '/*',
        ' pinMode(32, INPUT);',
        '*/',
        'gpio_set_direction(GPIO_NUM_4, GPIO_MODE_OUTPUT);',
      ].join('\n'),
    );
    const pins = detectPinUses([f]).map((p) => [p.gpio, p.purpose]);
    expect(pins).toContainEqual([48, 'led_pin']);
    expect(pins).toContainEqual([0, 'buttonpin']);
    expect(pins).toContainEqual([2, 'output']);
    expect(pins).toContainEqual([2, 'digitalwrite']);
    expect(pins).toContainEqual([8, 'sda']);
    expect(pins).toContainEqual([9, 'scl']);
    expect(pins).toContainEqual([12, 'sck']);
    expect(pins).toContainEqual([13, 'miso']);
    expect(pins).toContainEqual([11, 'mosi']);
    expect(pins).toContainEqual([10, 'cs']);
    expect(pins).toContainEqual([16, 'rx']);
    expect(pins).toContainEqual([17, 'tx']);
    expect(pins).toContainEqual([4, 'gpio']);
    expect(pins.some(([g]) => g === 3)).toBe(false); // `int counter = 3`
    expect(pins.some(([g]) => g === 30 || g === 31 || g === 32)).toBe(false);
  });

  it('CircuitPython board.IO and files without text are skipped', () => {
    const pins = detectPinUses([file('code.py', 'led = digitalio.DigitalInOut(board.IO13)'), { path: 'x.py', size: 10 }]);
    expect(pins.map((p) => p.gpio)).toEqual([13]);
  });
});
