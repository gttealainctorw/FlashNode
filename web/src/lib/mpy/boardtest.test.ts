import { describe, expect, it } from 'vitest';
import {
  BOARDTEST_SENTINEL,
  BoardTestError,
  boardTestCode,
  buildCertificate,
  certificateQrText,
  confirmLed,
  formatMac,
  parseBoardTestOutput,
  runBoardTest,
  skipLed,
  TEST_ORDER,
  TEST_SUMMARY_KEYS,
} from './boardtest';
import { parseFnSnippet } from './pyLiteral';
import { RawRepl } from './rawRepl';
import { MicroPythonSimulator, type SimulatorOptions } from './simulator';

function setup(sim: SimulatorOptions = {}) {
  const board = new MicroPythonSimulator({ tickMs: 1, ...sim });
  const repl = new RawRepl(board.createChannel(), { classicChunkDelayMs: 0, enterTimeoutMs: 300 });
  return { board, repl };
}

const line = (r: Record<string, unknown>): string => `boot noise\r\n${BOARDTEST_SENTINEL}${JSON.stringify({ v: 1, r })}\r\n`;

describe('boardTestCode', () => {
  it('encodes the options as arguments and keeps one try/except per test', () => {
    const code = boardTestCode({ sda: 21, scl: 22, led: { pin: 2, activeLow: true }, ble: false });
    expect(parseFnSnippet(code)).toEqual({ name: 'boardtest', args: [21, 22, 2, 'gpio', 1, 100000, 1, 0] });
    for (const id of ['platform', 'cpu', 'temp', 'flash', 'ram', 'psram', 'id', 'wifi', 'ble', 'i2c', 'led']) {
      expect(code).toContain(`t('${id}',`);
    }
    expect(code).toContain(BOARDTEST_SENTINEL);
    // each probe is a function guarded by the shared try/except helper
    expect(code).toMatch(/def t\(k,f\):\n gc\.collect\(\)\n try:r\[k\]=f\(\)\n except \(ImportError,AttributeError,NotImplementedError\) as e:/);
  });

  it('no pins / no led become None', () => {
    expect(parseFnSnippet(boardTestCode())?.args).toEqual([null, null, null, 'gpio', 0, 100000, 1, 1]);
  });

  it('neopixel LEDs are supported', () => {
    expect(parseFnSnippet(boardTestCode({ led: { pin: 48, kind: 'neopixel' } }))?.args[3]).toBe('neopixel');
  });

  it('is small enough to compile on a small board', () => {
    expect(boardTestCode({ sda: 1, scl: 2, led: { pin: 3 } }).length).toBeLessThan(3500);
  });
});

describe('parseBoardTestOutput', () => {
  const healthy = {
    platform: { impl: 'micropython', ver: '1.24.1', machine: 'ESP32S3 module', release: '1.24.1' },
    cpu: { mhz: 240 },
    temp: { c: 43.2 },
    flash: { bytes: 8 * 1048576 },
    ram: { free: 150000, used: 80000 },
    psram: { hint: true },
    id: { uid: 'a4cf12ab34cd', mac: 'a4cf12ab34cd' },
    wifi: { n: 7, best: -41 },
    ble: { n: 4, best: -60 },
    i2c: { addrs: [0x3c, 0x68] },
    led: { pin: 48 },
  };

  it('parses a healthy board into ok results with i18n keys and an info summary', () => {
    const rep = parseBoardTestOutput(line(healthy), { declaredFlashBytes: 8 * 1048576, expectPsram: true });
    expect(rep.results.map((r) => r.id)).toEqual([...TEST_ORDER]);
    expect(rep.results.every((r) => r.status === 'ok')).toBe(true);
    expect(rep.overall).toBe('pass');
    expect(rep.results.find((r) => r.id === 'i2c')).toMatchObject({ summaryKey: 'mpy.test.i2c.found', params: { n: 2, list: '0x3c 0x68' } });
    expect(rep.results.find((r) => r.id === 'led')).toMatchObject({ needsConfirmation: true });
    expect(rep.info).toMatchObject({ micropython: '1.24.1', freqMHz: 240, mac: 'a4cf12ab34cd', psram: true, flashBytes: 8 * 1048576, wifiNetworks: 7 });
    expect(rep.counts).toEqual({ ok: 11, warn: 0, fail: 0, skip: 0 });
  });

  it('a failing sub-test does not hide the others', () => {
    const rep = parseBoardTestOutput(line({ ...healthy, wifi: { err: "OSError('Wifi Internal Error')" }, temp: { skip: "ImportError('esp32')" } }));
    expect(rep.results.find((r) => r.id === 'wifi')).toMatchObject({ status: 'fail', summaryKey: 'mpy.test.wifi.error', detail: "OSError('Wifi Internal Error')" });
    expect(rep.results.find((r) => r.id === 'temp')).toMatchObject({ status: 'skip', summaryKey: 'mpy.test.temp.unsupported' });
    expect(rep.results.find((r) => r.id === 'cpu')?.status).toBe('ok');
    expect(rep.overall).toBe('fail');
  });

  it('applies the thresholds and cross-checks with esptool', () => {
    const rep = parseBoardTestOutput(
      line({ ...healthy, temp: { c: 92 }, ram: { free: 12000, used: 1 }, wifi: { n: 0, best: null }, flash: { bytes: 4 * 1048576 }, psram: { hint: false } }),
      { declaredFlashBytes: 16 * 1048576, expectPsram: true },
    );
    const byId = Object.fromEntries(rep.results.map((r) => [r.id, r]));
    expect(byId['temp']).toMatchObject({ status: 'warn', summaryKey: 'mpy.test.temp.warm' });
    expect(byId['ram']).toMatchObject({ status: 'warn', summaryKey: 'mpy.test.ram.low' });
    expect(byId['wifi']).toMatchObject({ status: 'warn', summaryKey: 'mpy.test.wifi.none' });
    expect(byId['flash']).toMatchObject({ status: 'fail', summaryKey: 'mpy.test.flash.mismatch', params: { mb: 4, declaredMb: 16 } });
    expect(byId['psram']).toMatchObject({ status: 'fail', summaryKey: 'mpy.test.psram.missing' });
    expect(rep.overall).toBe('fail');
    expect(parseBoardTestOutput(line({ ...healthy, temp: { c: 110 } })).results.find((r) => r.id === 'temp')?.status).toBe('fail');
  });

  it('no psram is a skip unless esptool said it should be there; big heap implies psram', () => {
    expect(parseBoardTestOutput(line({ ...healthy, psram: { hint: false } })).results.find((r) => r.id === 'psram')).toMatchObject({ status: 'skip', summaryKey: 'mpy.test.psram.none' });
    expect(parseBoardTestOutput(line({ ...healthy, psram: { hint: false, heap: 2_000_000 } })).info.psram).toBe(true);
  });

  it('missing tests (not run) are skips; no I2C pins and no devices are skips', () => {
    const rep = parseBoardTestOutput(line({ platform: healthy.platform, i2c: { skip: 'no pins' } }));
    expect(rep.results.find((r) => r.id === 'ble')).toMatchObject({ status: 'skip', summaryKey: 'mpy.test.ble.skipped' });
    expect(rep.results.find((r) => r.id === 'i2c')?.status).toBe('skip');
    expect(parseBoardTestOutput(line({ ...healthy, i2c: { addrs: [] } })).results.find((r) => r.id === 'i2c')).toMatchObject({ status: 'skip', summaryKey: 'mpy.test.i2c.none' });
    expect(rep.overall).toBe('pass');
  });

  it('rejects output without the sentinel or with broken JSON', () => {
    expect(() => parseBoardTestOutput('hello\r\n')).toThrow(BoardTestError);
    const err = (() => {
      try {
        parseBoardTestOutput(`${BOARDTEST_SENTINEL}{not json`);
      } catch (e) {
        return e as BoardTestError;
      }
    })();
    expect(err?.reason).toBe('bad-output');
  });

  it('ignores a mac that is not 12 hex digits', () => {
    expect(parseBoardTestOutput(line({ id: { uid: 'abcd', mac: 'zz' } })).info.mac).toBeUndefined();
    expect(formatMac('a4cf12ab34cd')).toBe('A4:CF:12:AB:34:CD');
  });

  it('every emitted summary key is in TEST_SUMMARY_KEYS', () => {
    const variants = [
      healthy,
      { ...healthy, temp: { c: 99 }, ram: { free: 100, used: 1 }, wifi: { n: 0, best: null }, psram: { hint: false }, i2c: { addrs: [] }, id: {} },
      { platform: { err: 'x' }, cpu: { mhz: 0 }, temp: { c: 120 }, flash: { bytes: 1 }, ble: { skip: 'x' } },
    ];
    for (const v of variants) {
      for (const r of parseBoardTestOutput(line(v), { declaredFlashBytes: 2, expectPsram: true }).results) expect(TEST_SUMMARY_KEYS).toContain(r.summaryKey);
    }
    const base = parseBoardTestOutput(line(healthy));
    for (const ok of [true, false]) for (const r of confirmLed(base, ok).results) expect(TEST_SUMMARY_KEYS).toContain(r.summaryKey);
  });
});

describe('confirmLed', () => {
  it('turns the pending LED check into ok or fail', () => {
    const base = parseBoardTestOutput(line({ led: { pin: 2 } }));
    expect(base.results.find((r) => r.id === 'led')?.needsConfirmation).toBe(true);
    const yes = confirmLed(base, true);
    expect(yes.results.find((r) => r.id === 'led')).toMatchObject({ status: 'ok', summaryKey: 'mpy.test.led.confirmed' });
    expect(yes.results.find((r) => r.id === 'led')?.needsConfirmation).toBeUndefined();
    const no = confirmLed(base, false);
    expect(no.overall).toBe('fail');
  });
});

describe('skipLed', () => {
  it('turns the pending LED check into a skip, never a failure', () => {
    const base = parseBoardTestOutput(line({ led: { pin: 2 } }));
    const skipped = skipLed(base);
    expect(skipped.results.find((r) => r.id === 'led')).toMatchObject({ status: 'skip', summaryKey: 'mpy.test.led.skipped' });
    expect(skipped.results.find((r) => r.id === 'led')?.needsConfirmation).toBeUndefined();
    expect(skipped.overall).not.toBe('fail');
    expect(skipped.counts.skip).toBeGreaterThan(0);
  });
});

describe('end to end against the simulator', () => {
  it('runs the generated program on the fake board and parses it', async () => {
    const { repl, board } = setup({ wifiNetworks: [{ ssid: 'A', rssi: -50 }, { ssid: 'B', rssi: -80 }], i2cAddresses: [0x76], flashBytes: 4 * 1048576 });
    const rep = await runBoardTest(repl, { sda: 21, scl: 22, led: { pin: 2 } }, { declaredFlashBytes: 4 * 1048576 });
    expect(rep.overall).toBe('pass');
    expect(rep.info.wifiNetworks).toBe(2);
    expect(rep.info.i2cAddresses).toEqual([0x76]);
    expect(rep.info.mac).toBe('a4cf12ab34cd');
    expect(board.history).toHaveLength(1);
  });

  it('the simulator can fake a mismatching flash and a broken radio', async () => {
    const { repl } = setup({ flashBytes: 2 * 1048576, boardTest: { wifi: { err: "OSError('radio')" } } });
    const rep = await runBoardTest(repl, {}, { declaredFlashBytes: 16 * 1048576 });
    expect(rep.results.find((r) => r.id === 'flash')?.status).toBe('fail');
    expect(rep.results.find((r) => r.id === 'wifi')?.status).toBe('fail');
    expect(rep.results.find((r) => r.id === 'i2c')?.status).toBe('skip');
  });
});

describe('certificate', () => {
  const rep = parseBoardTestOutput(line({ platform: { impl: 'micropython', ver: '1.24.1', machine: 'm', release: 'r' }, flash: { bytes: 4 * 1048576 }, id: { uid: 'a4cf12ab34cd', mac: 'a4cf12ab34cd' }, wifi: { n: 0, best: null } }));

  it('has a deterministic id, date, chip, mac and results', () => {
    const now = new Date('2026-12-10T15:30:00Z');
    const a = buildCertificate(rep, { chip: 'ESP32-S3', now });
    const b = buildCertificate(rep, { chip: 'ESP32-S3', now });
    expect(a).toEqual(b);
    expect(a.id).toMatch(/^FN-20261210-[0-9A-F]{8}$/);
    expect(a).toMatchObject({ issuedAt: '2026-12-10T15:30:00.000Z', chip: 'ESP32-S3', mac: 'A4:CF:12:AB:34:CD', flashMb: 4, firmware: 'micropython 1.24.1', overall: 'warn' });
    expect(a.results.find((r) => r.id === 'wifi')).toMatchObject({ status: 'warn' });
    expect(buildCertificate(rep, { chip: 'ESP32-S3', now: new Date('2026-12-10T15:31:00Z') }).id).not.toBe(a.id);
    expect(buildCertificate(rep, { chip: 'ESP32-S3', mac: 'AA:BB:CC:DD:EE:FF', now }).mac).toBe('AA:BB:CC:DD:EE:FF');
  });

  it('QR text is compact, offline and lists what to check', () => {
    const c = buildCertificate(rep, { chip: 'ESP32-S3', now: new Date('2026-12-10T15:30:00Z') });
    const text = certificateQrText(c);
    expect(text).toBe(`FLASHNODE-CERT/1;ID=${c.id};CHIP=ESP32-S3;MAC=A4:CF:12:AB:34:CD;DATE=2026-12-10;RESULT=WARN;CHECK=wifi`);
    expect(text).not.toMatch(/https?:/);
  });
});
