/**
 * Board self-test. `boardTestCode()` returns one MicroPython program that runs each sub-test in its own
 * try/except (a failure never aborts the rest) and prints a single JSON line behind a sentinel.
 * `parseBoardTestOutput()` turns that line into a `BoardTestReport` with i18n keys (no prose), and
 * `buildCertificate()` produces the data model of the printable "test certificate".
 */
import { crc32 } from './bytes';
import { fnSnippet } from './pyLiteral';
import type { RawRepl } from './rawRepl';

export const BOARDTEST_FN = 'boardtest';
export const BOARDTEST_SENTINEL = '@@FLASHNODE_TEST@@';

export interface BoardTestOptions {
  /** I2C pins to scan (the chip's defaults, from lib/pins). Both required to scan. */
  sda?: number;
  scl?: number;
  i2cFreq?: number;
  /** LED to blink. `neopixel` for single-wire RGB LEDs (e.g. GPIO48 on some S3 boards). */
  led?: { pin: number; kind?: 'gpio' | 'neopixel'; activeLow?: boolean };
  /** Default true. */
  wifi?: boolean;
  /** Default true (skipped gracefully when the firmware has no `bluetooth`). */
  ble?: boolean;
}

export function boardTestCode(options: BoardTestOptions = {}): string {
  const args = [
    options.sda ?? null,
    options.scl ?? null,
    options.led?.pin ?? null,
    options.led?.kind ?? 'gpio',
    options.led?.activeLow ? 1 : 0,
    options.i2cFreq ?? 100000,
    options.wifi === false ? 0 : 1,
    options.ble === false ? 0 : 1,
  ];
  // a = (sda, scl, ledPin, ledKind, ledActiveLow, i2cFreq, doWifi, doBle)
  return fnSnippet(
    BOARDTEST_FN,
    args,
    `import sys,gc,json
r={}
def t(k,f):
 gc.collect()
 try:r[k]=f()
 except (ImportError,AttributeError,NotImplementedError) as e:r[k]={'skip':repr(e)[:60]}
 except Exception as e:r[k]={'err':repr(e)[:60]}
def plat():
 import os
 u=os.uname()
 i=sys.implementation
 return {'impl':i.name,'ver':'.'.join(str(x) for x in i.version[:3]),'machine':u.machine,'release':u.release}
def cpu():
 import machine
 return {'mhz':machine.freq()//1000000}
def temp():
 import esp32
 try:return {'c':round(esp32.mcu_temperature(),1)}
 except AttributeError:return {'c':round((esp32.raw_temperature()-32)/1.8,1)}
def flash():
 import esp
 return {'bytes':esp.flash_size()}
def mem():
 gc.collect()
 return {'free':gc.mem_free(),'used':gc.mem_alloc()}
def psram():
 import os
 d={'hint':'spiram' in os.uname().machine.lower()}
 try:
  import esp32
  d['heap']=sum(x[0] for x in esp32.idf_heap_info(esp32.HEAP_DATA))
 except Exception:pass
 return d
def ids():
 import machine,binascii
 d={'uid':binascii.hexlify(machine.unique_id()).decode()}
 try:
  import network
  d['mac']=binascii.hexlify(network.WLAN(network.STA_IF).config('mac')).decode()
 except Exception:pass
 return d
def wf():
 import network
 w=network.WLAN(network.STA_IF)
 w.active(True)
 s=w.scan()
 return {'n':len(s),'best':max([x[3] for x in s]) if s else None}
def ble():
 import bluetooth,time
 b=bluetooth.BLE()
 b.active(True)
 st={'a':set(),'rssi':None,'done':0}
 def irq(ev,d):
  if ev==5:
   st['a'].add(bytes(d[1]))
   if st['rssi'] is None or d[3]>st['rssi']:st['rssi']=d[3]
  elif ev==6:st['done']=1
 b.irq(irq)
 b.gap_scan(2000,30000,30000,True)
 t0=time.ticks_ms()
 while not st['done'] and time.ticks_diff(time.ticks_ms(),t0)<3500:time.sleep_ms(50)
 try:b.gap_scan(None)
 except Exception:pass
 b.active(False)
 return {'n':len(st['a']),'best':st['rssi']}
def i2():
 if a[0] is None or a[1] is None:return {'skip':'no pins'}
 from machine import Pin,I2C
 try:i=I2C(0,sda=Pin(a[0]),scl=Pin(a[1]),freq=a[5])
 except Exception:
  from machine import SoftI2C
  i=SoftI2C(sda=Pin(a[0]),scl=Pin(a[1]),freq=a[5])
 return {'addrs':i.scan()}
def led():
 if a[2] is None:return {'skip':'no led'}
 from machine import Pin
 import time
 if a[3]=='neopixel':
  import neopixel
  n=neopixel.NeoPixel(Pin(a[2]),1)
  for c in ((0,0,40),(0,0,0),(0,0,40),(0,0,0)):
   n[0]=c;n.write();time.sleep_ms(200)
 else:
  p=Pin(a[2],Pin.OUT)
  for i in range(6):
   p.value((1-(i&1))^a[4]);time.sleep_ms(150)
  p.value(a[4])
 return {'pin':a[2]}
t('platform',plat)
t('cpu',cpu)
t('temp',temp)
t('flash',flash)
t('ram',mem)
t('psram',psram)
t('id',ids)
if a[6]:t('wifi',wf)
if a[7]:t('ble',ble)
t('i2c',i2)
t('led',led)
print('${BOARDTEST_SENTINEL}'+json.dumps({'v':1,'r':r}))`,
  );
}

// ---- report --------------------------------------------------------------------------------------------------

export type TestId = 'platform' | 'cpu' | 'temp' | 'flash' | 'ram' | 'psram' | 'id' | 'wifi' | 'ble' | 'i2c' | 'led';
export type TestStatus = 'ok' | 'warn' | 'fail' | 'skip';
export const TEST_ORDER: readonly TestId[] = ['platform', 'cpu', 'temp', 'flash', 'ram', 'psram', 'id', 'wifi', 'ble', 'i2c', 'led'];

export interface TestResult {
  readonly id: TestId;
  readonly status: TestStatus;
  /** i18n key, always `mpy.test.<id>.<variant>`; see TEST_SUMMARY_KEYS. */
  readonly summaryKey: string;
  /** Values to interpolate into the message (numbers and short strings). */
  readonly params: Readonly<Record<string, string | number>>;
  /** Raw device error text for the "details" disclosure (English, from the board). */
  readonly detail?: string;
  /** The user must look at the board and confirm (LED). */
  readonly needsConfirmation?: boolean;
}

export interface BoardTestInfo {
  readonly micropython?: string;
  readonly implementation?: string;
  readonly machine?: string;
  readonly freqMHz?: number;
  readonly tempC?: number;
  /** Flash size according to the firmware. */
  readonly flashBytes?: number;
  readonly ramFree?: number;
  readonly psram?: boolean;
  /** 12 hex digits, lowercase, no separators. */
  readonly mac?: string;
  readonly uid?: string;
  readonly wifiNetworks?: number;
  readonly bleDevices?: number;
  readonly i2cAddresses?: readonly number[];
}

export interface BoardTestReport {
  readonly results: readonly TestResult[];
  readonly overall: 'pass' | 'warn' | 'fail';
  readonly counts: Readonly<Record<TestStatus, number>>;
  readonly info: BoardTestInfo;
}

/** What the caller already knows from esptool, to cross-check the firmware's view. */
export interface BoardTestContext {
  /** Flash size detected by esptool (bytes). A mismatch with `esp.flash_size()` is reported as a failure. */
  declaredFlashBytes?: number;
  /** The board is expected to have PSRAM (e.g. esptool reported it): its absence becomes a failure. */
  expectPsram?: boolean;
}

export class BoardTestError extends Error {
  override name = 'BoardTestError';
  readonly reason: 'no-output' | 'bad-output';
  readonly sample: string;
  constructor(reason: 'no-output' | 'bad-output', sample: string) {
    super(reason === 'no-output' ? 'The board test printed no result' : 'The board test result is malformed');
    this.reason = reason;
    this.sample = sample.slice(-300);
  }
}

type Raw = Record<string, unknown>;
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const asRaw = (v: unknown): Raw => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});

/** Pure: stdout of the test program -> report. */
export function parseBoardTestOutput(stdout: string, ctx: BoardTestContext = {}): BoardTestReport {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((l) => l.startsWith(BOARDTEST_SENTINEL));
  if (!line) throw new BoardTestError('no-output', stdout);
  let parsed: unknown;
  try {
    parsed = JSON.parse(line.slice(BOARDTEST_SENTINEL.length));
  } catch {
    throw new BoardTestError('bad-output', line);
  }
  const raw = asRaw(asRaw(parsed)['r']);
  const info: { -readonly [K in keyof BoardTestInfo]: BoardTestInfo[K] } = {};
  const results: TestResult[] = [];

  const add = (id: TestId, status: TestStatus, variant: string, params: Record<string, string | number> = {}, extra: Partial<TestResult> = {}): void => {
    results.push({ id, status, summaryKey: `mpy.test.${id}.${variant}`, params, ...extra });
  };

  for (const id of TEST_ORDER) {
    const r = raw[id];
    if (r === undefined) {
      add(id, 'skip', 'skipped');
      continue;
    }
    const d = asRaw(r);
    if (typeof d['err'] === 'string') {
      add(id, 'fail', 'error', {}, { detail: d['err'] });
      continue;
    }
    if (d['skip'] !== undefined) {
      add(id, 'skip', 'unsupported', {}, typeof d['skip'] === 'string' ? { detail: d['skip'] } : {});
      continue;
    }
    switch (id) {
      case 'platform': {
        const impl = str(d['impl']) ?? '?';
        const ver = str(d['ver']) ?? '?';
        info.implementation = impl;
        info.micropython = ver;
        const machine = str(d['machine']);
        if (machine !== undefined) info.machine = machine;
        add(id, 'ok', 'ok', { impl, version: ver, machine: machine ?? '' });
        break;
      }
      case 'cpu': {
        const mhz = num(d['mhz']) ?? 0;
        info.freqMHz = mhz;
        add(id, mhz > 0 ? 'ok' : 'warn', mhz > 0 ? 'ok' : 'odd', { mhz });
        break;
      }
      case 'temp': {
        const c = num(d['c']);
        if (c === undefined) {
          add(id, 'skip', 'unsupported');
          break;
        }
        info.tempC = c;
        // Typical idle die temperature is 35-60 C; the sensor reads high on a hot desk. Thresholds are heuristics.
        if (c >= 105) add(id, 'fail', 'hot', { c });
        else if (c >= 80) add(id, 'warn', 'warm', { c });
        else add(id, 'ok', 'ok', { c });
        break;
      }
      case 'flash': {
        const bytes = num(d['bytes']);
        if (bytes === undefined) {
          add(id, 'skip', 'unsupported');
          break;
        }
        info.flashBytes = bytes;
        const mb = bytes / 1048576;
        if (ctx.declaredFlashBytes !== undefined && ctx.declaredFlashBytes !== bytes) {
          add(id, 'fail', 'mismatch', { mb, declaredMb: ctx.declaredFlashBytes / 1048576 });
        } else add(id, 'ok', 'ok', { mb });
        break;
      }
      case 'ram': {
        const free = num(d['free']) ?? 0;
        info.ramFree = free;
        if (free < 30000) add(id, 'warn', 'low', { freeKb: Math.round(free / 1024) });
        else add(id, 'ok', 'ok', { freeKb: Math.round(free / 1024) });
        break;
      }
      case 'psram': {
        const heap = num(d['heap']) ?? 0;
        // VERIFY: a data heap above ~600 KB can only be explained by external RAM (internal SRAM tops out at 520 KB).
        const has = d['hint'] === true || heap > 600 * 1024;
        info.psram = has;
        if (has) add(id, 'ok', 'ok', {});
        else if (ctx.expectPsram) add(id, 'fail', 'missing');
        else add(id, 'skip', 'none');
        break;
      }
      case 'id': {
        const uid = str(d['uid']);
        const mac = str(d['mac']);
        if (uid) info.uid = uid;
        if (mac && /^[0-9a-f]{12}$/i.test(mac)) info.mac = mac.toLowerCase();
        if (uid || info.mac) add(id, 'ok', 'ok', { mac: info.mac ? formatMac(info.mac) : '', uid: uid ?? '' });
        else add(id, 'warn', 'none');
        break;
      }
      case 'wifi': {
        const n = num(d['n']) ?? 0;
        const best = num(d['best']);
        info.wifiNetworks = n;
        if (n > 0) add(id, 'ok', 'ok', { n, best: best ?? 0 });
        else add(id, 'warn', 'none');
        break;
      }
      case 'ble': {
        const n = num(d['n']) ?? 0;
        info.bleDevices = n;
        add(id, 'ok', 'ok', { n, best: num(d['best']) ?? 0 });
        break;
      }
      case 'i2c': {
        const addrs = Array.isArray(d['addrs']) ? (d['addrs'] as unknown[]).filter((x): x is number => typeof x === 'number') : [];
        info.i2cAddresses = addrs;
        if (addrs.length > 0) add(id, 'ok', 'found', { n: addrs.length, list: addrs.map((x) => '0x' + x.toString(16).padStart(2, '0')).join(' ') });
        else add(id, 'skip', 'none');
        break;
      }
      case 'led': {
        add(id, 'ok', 'blinked', { pin: num(d['pin']) ?? 0 }, { needsConfirmation: true });
        break;
      }
    }
  }

  const counts: Record<TestStatus, number> = { ok: 0, warn: 0, fail: 0, skip: 0 };
  for (const r of results) counts[r.status]++;
  return { results, counts, info, overall: counts.fail > 0 ? 'fail' : counts.warn > 0 ? 'warn' : 'pass' };
}

/** Applies the user's answer to "did the LED blink?" (the only test that needs eyes). */
export function confirmLed(report: BoardTestReport, blinked: boolean): BoardTestReport {
  const results = report.results.map((r): TestResult => {
    if (r.id !== 'led' || !r.needsConfirmation) return r;
    const { needsConfirmation: _drop, ...rest } = r;
    void _drop;
    return blinked ? { ...rest, status: 'ok', summaryKey: 'mpy.test.led.confirmed' } : { ...rest, status: 'fail', summaryKey: 'mpy.test.led.notseen' };
  });
  const counts: Record<TestStatus, number> = { ok: 0, warn: 0, fail: 0, skip: 0 };
  for (const r of results) counts[r.status]++;
  return { ...report, results, counts, overall: counts.fail > 0 ? 'fail' : counts.warn > 0 ? 'warn' : 'pass' };
}

/** The user has no LED to look at (or does not want to answer): the LED check becomes "skipped", not a failure. */
export function skipLed(report: BoardTestReport): BoardTestReport {
  const results = report.results.map((r): TestResult => {
    if (r.id !== 'led' || !r.needsConfirmation) return r;
    const { needsConfirmation: _drop, ...rest } = r;
    void _drop;
    return { ...rest, status: 'skip', summaryKey: 'mpy.test.led.skipped' };
  });
  const counts: Record<TestStatus, number> = { ok: 0, warn: 0, fail: 0, skip: 0 };
  for (const r of results) counts[r.status]++;
  return { ...report, results, counts, overall: counts.fail > 0 ? 'fail' : counts.warn > 0 ? 'warn' : 'pass' };
}

/** Every i18n key `parseBoardTestOutput` / `confirmLed` can emit (keeps the translation files honest). */
export const TEST_SUMMARY_KEYS: readonly string[] = [
  ...TEST_ORDER.flatMap((id) => [`mpy.test.${id}.skipped`, `mpy.test.${id}.error`, `mpy.test.${id}.unsupported`]),
  'mpy.test.platform.ok',
  'mpy.test.cpu.ok',
  'mpy.test.cpu.odd',
  'mpy.test.temp.ok',
  'mpy.test.temp.warm',
  'mpy.test.temp.hot',
  'mpy.test.flash.ok',
  'mpy.test.flash.mismatch',
  'mpy.test.ram.ok',
  'mpy.test.ram.low',
  'mpy.test.psram.ok',
  'mpy.test.psram.missing',
  'mpy.test.psram.none',
  'mpy.test.id.ok',
  'mpy.test.id.none',
  'mpy.test.wifi.ok',
  'mpy.test.wifi.none',
  'mpy.test.ble.ok',
  'mpy.test.i2c.found',
  'mpy.test.i2c.none',
  'mpy.test.led.blinked',
  'mpy.test.led.confirmed',
  'mpy.test.led.notseen',
];

export function formatMac(hex12: string): string {
  return (hex12.toLowerCase().match(/.{2}/g) ?? []).join(':').toUpperCase();
}

/** Runs the test on the board and parses it. */
export async function runBoardTest(repl: RawRepl, options: BoardTestOptions = {}, ctx: BoardTestContext = {}): Promise<BoardTestReport> {
  const { stdout } = await repl.exec(boardTestCode(options), { timeoutMs: 45000 });
  return parseBoardTestOutput(stdout, ctx);
}

// ---- certificate ---------------------------------------------------------------------------------------------

export interface TestCertificate {
  /** e.g. "FN-20261210-3FA91C04". Deterministic for the same inputs. */
  readonly id: string;
  /** ISO-8601 UTC. */
  readonly issuedAt: string;
  readonly chip: string;
  /** "AA:BB:CC:DD:EE:FF" or undefined. */
  readonly mac: string | undefined;
  readonly flashMb: number | undefined;
  readonly firmware: string | undefined;
  readonly overall: BoardTestReport['overall'];
  readonly results: readonly { readonly id: TestId; readonly status: TestStatus; readonly summaryKey: string; readonly params: TestResult['params'] }[];
}

export function buildCertificate(
  report: BoardTestReport,
  meta: { chip: string; mac?: string | undefined; now?: Date },
): TestCertificate {
  const now = meta.now ?? new Date();
  const issuedAt = now.toISOString();
  const mac = meta.mac ?? (report.info.mac ? formatMac(report.info.mac) : undefined);
  const results = report.results.map(({ id, status, summaryKey, params }) => ({ id, status, summaryKey, params }));
  const seed = [mac ?? '', meta.chip, issuedAt, ...results.map((r) => `${r.id}:${r.status}`)].join('|');
  const hash = crc32(new TextEncoder().encode(seed)).toString(16).padStart(8, '0').toUpperCase();
  return {
    id: `FN-${issuedAt.slice(0, 10).replace(/-/g, '')}-${hash}`,
    issuedAt,
    chip: meta.chip,
    mac,
    flashMb: report.info.flashBytes !== undefined ? report.info.flashBytes / 1048576 : undefined,
    firmware: report.info.micropython ? `${report.info.implementation ?? 'micropython'} ${report.info.micropython}` : undefined,
    overall: report.overall,
    results,
  };
}

/** Compact text for the certificate QR (plain, no URL: nothing is sent anywhere). */
export function certificateQrText(c: TestCertificate): string {
  const bad = c.results.filter((r) => r.status === 'fail' || r.status === 'warn').map((r) => r.id);
  return [
    'FLASHNODE-CERT/1',
    `ID=${c.id}`,
    `CHIP=${c.chip}`,
    ...(c.mac ? [`MAC=${c.mac}`] : []),
    `DATE=${c.issuedAt.slice(0, 10)}`,
    `RESULT=${c.overall.toUpperCase()}`,
    ...(bad.length ? [`CHECK=${bad.join(',')}`] : []),
  ].join(';');
}
