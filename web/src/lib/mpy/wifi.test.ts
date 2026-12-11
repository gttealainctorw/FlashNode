import { describe, expect, it } from 'vitest';
import { chipFromMachine, readDeviceInfo } from './deviceInfo';
import { DeviceFiles } from './files';
import { RawRepl } from './rawRepl';
import { MicroPythonSimulator, type SimulatorOptions } from './simulator';
import {
  clearWifiConfig,
  hasWifiBootBlock,
  installWifiBootBlock,
  removeWifiBootBlock,
  saveWifiConfig,
  scanWifi,
  testWifiConnection,
  WIFI_BLOCK_END,
  WIFI_BLOCK_START,
  wifiCode,
} from './wifi';

const NETWORKS = [
  { ssid: 'Casa', rssi: -48, channel: 1, authmode: 3, password: 'correct horse' },
  { ssid: 'Casa', rssi: -70, channel: 11, authmode: 3, password: 'correct horse' },
  { ssid: 'Cafe', rssi: -71, channel: 6, authmode: 0 },
  { ssid: '', rssi: -60, channel: 3, authmode: 3, hidden: true },
  { ssid: 'Lejos', rssi: -90, channel: 9, authmode: 6, password: 'x' },
];

function setup(sim: SimulatorOptions = {}) {
  const board = new MicroPythonSimulator({ tickMs: 1, wifiNetworks: NETWORKS, ...sim });
  const repl = new RawRepl(board.createChannel(), { classicChunkDelayMs: 0, enterTimeoutMs: 300 });
  return { board, repl, files: new DeviceFiles(repl) };
}

describe('scanWifi', () => {
  it('returns one row per SSID (strongest), sorted, hidden networks excluded by default', async () => {
    const { repl } = setup();
    const nets = await scanWifi(repl);
    expect(nets.map((n) => n.ssid)).toEqual(['Casa', 'Cafe', 'Lejos']);
    expect(nets[0]).toMatchObject({ rssi: -48, channel: 1, auth: 'wpa2', secure: true, hidden: false });
    expect(nets[1]).toMatchObject({ auth: 'open', secure: false });
    expect(nets[2]).toMatchObject({ auth: 'wpa3' });
  });

  it('can include hidden networks', async () => {
    const { repl } = setup();
    const nets = await scanWifi(repl, { includeHidden: true });
    expect(nets.some((n) => n.hidden && n.ssid === '')).toBe(true);
  });

  it('handles an empty scan and unknown auth modes', async () => {
    const a = setup({ wifiNetworks: [] });
    expect(await scanWifi(a.repl)).toEqual([]);
    const b = setup({ wifiNetworks: [{ ssid: 'X', rssi: -1, authmode: 42 }] });
    expect((await scanWifi(b.repl))[0]?.auth).toBe('unknown');
  });
});

describe('testWifiConnection', () => {
  it('reports ip and rssi on success', async () => {
    const { repl } = setup();
    expect(await testWifiConnection(repl, { ssid: 'Casa', password: 'correct horse' })).toEqual({ ok: true, ip: '192.168.1.42', rssi: -48 });
    expect(await testWifiConnection(repl, { ssid: 'Cafe', password: '' })).toMatchObject({ ok: true });
  });

  it('reports the failure reason', async () => {
    const { repl } = setup();
    expect(await testWifiConnection(repl, { ssid: 'Casa', password: 'nope' })).toEqual({ ok: false, reason: 'wrong-password' });
    expect(await testWifiConnection(repl, { ssid: 'Missing', password: 'x' })).toEqual({ ok: false, reason: 'no-ap' });
  });

  it('puts the credentials only in the argument literal, never in the fixed body', () => {
    const code = wifiCode.connect("my'ssid", 'p"w\\d\n', 9000);
    const [header, args, ...body] = code.split('\n');
    expect(header).toBe('#fn:wconn');
    expect(args).toBe("a=('my\\'ssid','p\"w\\\\d\\n',9000,)");
    expect(body.join('\n')).not.toContain('p"w');
  });

  it('never leaks the password into errors or thrown messages', async () => {
    const { repl, board } = setup();
    board.failNext('wconn', 'OSError', 'Wifi Internal Error');
    const err = await testWifiConnection(repl, { ssid: 'Casa', password: 'TOP-SECRET-PW' }).catch((e: unknown) => e as Error);
    expect(String((err as Error).message) + String((err as Error).stack)).not.toContain('TOP-SECRET-PW');
  });
});

describe('boot.py block', () => {
  it('adds the block to an empty boot.py', () => {
    const out = installWifiBootBlock('');
    expect(out.startsWith(WIFI_BLOCK_START)).toBe(true);
    expect(out.trimEnd().endsWith(WIFI_BLOCK_END)).toBe(true);
    expect(out).toContain("json.load(open('/wifi.json'))");
    expect(out).not.toMatch(/password\s*=/);
    expect(hasWifiBootBlock(out)).toBe(true);
  });

  it('preserves the user code before and after, and is idempotent', () => {
    const user = "import esp\nesp.osdebug(None)\n\n# my stuff\nprint('boot')\n";
    const once = installWifiBootBlock(user);
    expect(once.startsWith(user)).toBe(true);
    expect(installWifiBootBlock(once)).toBe(once);
    expect(installWifiBootBlock(installWifiBootBlock(once))).toBe(once);
    expect(removeWifiBootBlock(once).trimEnd()).toBe(user.trimEnd());
  });

  it('replaces an existing (old) block in place, keeping text around it', () => {
    const old = `before()\n${WIFI_BLOCK_START} v0\nOLD CODE\n${WIFI_BLOCK_END}\nafter()\n`;
    const out = installWifiBootBlock(old);
    expect(out).not.toContain('OLD CODE');
    expect(out.startsWith('before()\n')).toBe(true);
    expect(out.endsWith('after()\n')).toBe(true);
    expect(out.split(WIFI_BLOCK_START)).toHaveLength(2);
  });

  it('adds a newline when the file does not end with one and keeps CRLF files CRLF', () => {
    expect(installWifiBootBlock('x = 1')).toMatch(/^x = 1\n\n# >>> flashnode wifi/);
    const crlf = installWifiBootBlock('a = 1\r\nb = 2\r\n');
    expect(crlf.replace(/\r\n/g, '')).not.toContain('\n');
    expect(installWifiBootBlock(crlf)).toBe(crlf);
  });

  it('an orphan start marker (no end) does not swallow user code', () => {
    const broken = `keep_me()\n${WIFI_BLOCK_START}\nuser_code_after_orphan()\n`;
    const out = installWifiBootBlock(broken);
    expect(out).toContain('keep_me()');
    expect(out).toContain('user_code_after_orphan()');
    expect(installWifiBootBlock(out)).toBe(out);
  });

  it('is valid, indentation-consistent Python (spot check)', () => {
    const block = installWifiBootBlock('');
    const lines = block.split('\n').filter((l) => l.trim() !== '' && !l.startsWith('#'));
    for (const l of lines) expect((l.length - l.trimStart().length) % 4).toBe(0);
    expect(lines.some((l) => l.startsWith('def _flashnode_wifi'))).toBe(true);
  });
});

describe('saveWifiConfig / clearWifiConfig', () => {
  it('writes wifi.json and a boot.py block, keeping the user boot.py', async () => {
    const { files, board } = setup({ files: { '/boot.py': "print('mine')\n" } });
    await saveWifiConfig(files, 'Casa', 'pw "quoted" \u00f1');
    expect(JSON.parse(board.readText('/wifi.json') as string)).toEqual({ ssid: 'Casa', password: 'pw "quoted" \u00f1' });
    const boot = board.readText('/boot.py') as string;
    expect(boot.startsWith("print('mine')\n")).toBe(true);
    expect(hasWifiBootBlock(boot)).toBe(true);
    expect(boot).not.toContain('pw "quoted"');
    // idempotent
    await saveWifiConfig(files, 'Casa2', 'pw2');
    expect(board.readText('/boot.py')).toBe(boot);
    expect(JSON.parse(board.readText('/wifi.json') as string).ssid).toBe('Casa2');
  });

  it('creates boot.py when it does not exist; autoConnect:false leaves it alone', async () => {
    const a = setup();
    await saveWifiConfig(a.files, 'Casa', 'pw');
    expect(hasWifiBootBlock(a.board.readText('/boot.py') as string)).toBe(true);
    const b = setup();
    await saveWifiConfig(b.files, 'Casa', 'pw', { autoConnect: false });
    expect(b.board.files.has('/boot.py')).toBe(false);
  });

  it('clearWifiConfig removes both, and tolerates missing files', async () => {
    const { files, board } = setup({ files: { '/boot.py': 'keep()\n' } });
    await clearWifiConfig(files); // nothing there yet
    await saveWifiConfig(files, 'Casa', 'pw');
    await clearWifiConfig(files);
    expect(board.files.has('/wifi.json')).toBe(false);
    expect((board.readText('/boot.py') as string).trim()).toBe('keep()');
  });
});

describe('device info', () => {
  it('reads implementation, version and mpy version', async () => {
    const { repl } = setup({ version: '1.25.0', mpyVersion: 6, machine: 'Generic ESP32S3 module with ESP32S3' });
    expect(await readDeviceInfo(repl)).toMatchObject({ implementation: 'micropython', version: '1.25.0', mpyVersion: 6, chip: 'ESP32-S3' });
  });

  it('guesses the chip from the machine string', () => {
    expect(chipFromMachine('ESP32 module with ESP32')).toBe('ESP32');
    expect(chipFromMachine('ESP32C3 module with ESP32C3')).toBe('ESP32-C3');
    expect(chipFromMachine('Raspberry Pi Pico W with RP2040')).toBeUndefined();
  });
});
