/**
 * Wi-Fi after flashing MicroPython: scan from the board, store credentials in `wifi.json`, install a guarded block
 * in `boot.py` that connects at boot, and test a connection.
 *
 * The password is only ever (a) inside the `a=(...)` literal of code sent over the serial line and (b) in
 * `wifi.json` on the board. It is never logged and never placed in boot.py.
 */
import { fnSnippet } from './pyLiteral';
import type { RawRepl } from './rawRepl';
import type { DeviceFiles } from './files';
import { FileOpError } from './files';

export const WIFI_FN = { scan: 'wscan', connect: 'wconn' } as const;

export const wifiCode = {
  scan: (): string =>
    fnSnippet(
      WIFI_FN.scan,
      [],
      `import network,json
w=network.WLAN(network.STA_IF)
w.active(True)
r=[]
for s in w.scan():
 try:n=s[0].decode()
 except:n=''
 r.append([n,s[3],s[2],s[4],s[5]])
print(json.dumps(r))`,
    ),
  connect: (ssid: string, password: string, timeoutMs: number): string =>
    fnSnippet(
      WIFI_FN.connect,
      [ssid, password, timeoutMs],
      `import network,time,json
w=network.WLAN(network.STA_IF)
w.active(True)
try:w.disconnect()
except:pass
w.connect(a[0],a[1])
t=time.ticks_ms()
while not w.isconnected() and time.ticks_diff(time.ticks_ms(),t)<a[2]:
 time.sleep_ms(100)
if w.isconnected():
 try:q=w.status('rssi')
 except:q=None
 print(json.dumps({'ok':1,'ip':w.ifconfig()[0],'rssi':q}))
else:
 s=w.status()
 r='timeout'
 for n,k in (('wrong-password','STAT_WRONG_PASSWORD'),('no-ap','STAT_NO_AP_FOUND'),('fail','STAT_CONNECT_FAIL')):
  if s==getattr(network,k,None):r=n
 try:w.disconnect()
 except:pass
 print(json.dumps({'ok':0,'reason':r}))`,
    ),
};

/** wifi_auth_mode_t names. 0..4 are documented by MicroPython; 5..9 follow ESP-IDF (VERIFY on other ports). */
export type WifiAuth =
  | 'open'
  | 'wep'
  | 'wpa'
  | 'wpa2'
  | 'wpa-wpa2'
  | 'wpa2-enterprise'
  | 'wpa3'
  | 'wpa2-wpa3'
  | 'wapi'
  | 'owe'
  | 'unknown';

const AUTH_NAMES: readonly WifiAuth[] = ['open', 'wep', 'wpa', 'wpa2', 'wpa-wpa2', 'wpa2-enterprise', 'wpa3', 'wpa2-wpa3', 'wapi', 'owe'];

export interface WifiNetwork {
  readonly ssid: string;
  readonly rssi: number;
  readonly channel: number;
  readonly authmode: number;
  readonly auth: WifiAuth;
  /** false only for open networks. */
  readonly secure: boolean;
  readonly hidden: boolean;
}

/** Scans from the board. Hidden/empty SSIDs are kept only with `includeHidden`. Strongest first, one row per SSID. */
export async function scanWifi(repl: RawRepl, options: { timeoutMs?: number; includeHidden?: boolean } = {}): Promise<WifiNetwork[]> {
  const rows = await repl.execJson<Array<[string, number, number, number, number]>>(wifiCode.scan(), {
    timeoutMs: options.timeoutMs ?? 25000,
  });
  const best = new Map<string, WifiNetwork>();
  for (const [ssid, rssi, channel, authmode, hiddenFlag] of rows) {
    const hidden = !!hiddenFlag || ssid === '';
    if (hidden && !options.includeHidden) continue;
    const net: WifiNetwork = {
      ssid,
      rssi,
      channel,
      authmode,
      auth: AUTH_NAMES[authmode] ?? 'unknown',
      secure: authmode !== 0,
      hidden,
    };
    const key = hidden ? `${ssid}\u0000${channel}` : ssid;
    const prev = best.get(key);
    if (!prev || prev.rssi < net.rssi) best.set(key, net);
  }
  return [...best.values()].sort((a, b) => b.rssi - a.rssi);
}

export type WifiFailReason = 'wrong-password' | 'no-ap' | 'fail' | 'timeout';

export type WifiConnectResult =
  | { readonly ok: true; readonly ip: string; readonly rssi: number | undefined }
  | { readonly ok: false; readonly reason: WifiFailReason };

export async function testWifiConnection(
  repl: RawRepl,
  creds: { ssid: string; password: string; timeoutMs?: number },
): Promise<WifiConnectResult> {
  const timeoutMs = creds.timeoutMs ?? 15000;
  const r = await repl.execJson<{ ok: number; ip?: string; rssi?: number | null; reason?: WifiFailReason }>(
    wifiCode.connect(creds.ssid, creds.password, timeoutMs),
    { timeoutMs: timeoutMs + 10000 },
  );
  if (r.ok) return { ok: true, ip: r.ip ?? '', rssi: r.rssi ?? undefined };
  return { ok: false, reason: r.reason ?? 'fail' };
}

// ---- boot.py block -----------------------------------------------------------------------------------------------

export const WIFI_BLOCK_START = '# >>> flashnode wifi';
export const WIFI_BLOCK_END = '# <<< flashnode wifi';
export const WIFI_CONFIG_PATH = '/wifi.json';
export const BOOT_PATH = '/boot.py';

const BLOCK_BODY = [
  WIFI_BLOCK_START + ' (managed by FlashNode; edit outside these markers)',
  'def _flashnode_wifi():',
  '    try:',
  '        import network, json, time',
  `        c = json.load(open('${WIFI_CONFIG_PATH}'))`,
  '        w = network.WLAN(network.STA_IF)',
  '        w.active(True)',
  '        if not w.isconnected():',
  "            w.connect(c['ssid'], c.get('password', ''))",
  '            t = time.ticks_ms()',
  '            while not w.isconnected() and time.ticks_diff(time.ticks_ms(), t) < 15000:',
  '                time.sleep_ms(100)',
  '    except Exception as e:',
  "        print('wifi:', e)",
  '_flashnode_wifi()',
  'del _flashnode_wifi',
  WIFI_BLOCK_END,
];

const BLOCK_RE = new RegExp(
  `^${WIFI_BLOCK_START}[^\\r\\n]*\\r?\\n(?:(?!^${WIFI_BLOCK_START})[\\s\\S])*?^${WIFI_BLOCK_END}[^\\r\\n]*(?:\\r?\\n|$)`,
  'm',
);

export const hasWifiBootBlock = (bootPy: string): boolean => BLOCK_RE.test(bootPy);

/** Adds (or replaces) the Wi-Fi block in a boot.py text. Idempotent; everything outside the markers is preserved. */
export function installWifiBootBlock(bootPy: string): string {
  const eol = bootPy.includes('\r\n') ? '\r\n' : '\n';
  const block = BLOCK_BODY.join(eol) + eol;
  if (BLOCK_RE.test(bootPy)) return bootPy.replace(BLOCK_RE, () => block);
  if (bootPy.trim() === '') return block;
  const base = bootPy.endsWith('\n') ? bootPy : bootPy + eol;
  return base + eol + block;
}

/** Removes the block, leaving the rest of boot.py untouched. */
export function removeWifiBootBlock(bootPy: string): string {
  return bootPy.replace(BLOCK_RE, () => '');
}

export function wifiConfigJson(ssid: string, password: string): string {
  return JSON.stringify({ ssid, password });
}

export interface SaveWifiOptions {
  /** Install the boot.py block so the board connects at every boot. Default true. */
  autoConnect?: boolean;
}

/** Writes wifi.json and (by default) the boot.py block, keeping the user's boot.py. */
export async function saveWifiConfig(files: DeviceFiles, ssid: string, password: string, options: SaveWifiOptions = {}): Promise<void> {
  await files.writeFile(WIFI_CONFIG_PATH, wifiConfigJson(ssid, password), { verify: true });
  if (options.autoConnect === false) return;
  let current = '';
  try {
    current = await files.readText(BOOT_PATH);
  } catch (e) {
    if (!(e instanceof FileOpError && e.code === 'not-found')) throw e;
  }
  await files.writeFile(BOOT_PATH, installWifiBootBlock(current), { verify: true });
}

/** Deletes wifi.json and the boot.py block. */
export async function clearWifiConfig(files: DeviceFiles): Promise<void> {
  try {
    await files.remove(WIFI_CONFIG_PATH);
  } catch (e) {
    if (!(e instanceof FileOpError && e.code === 'not-found')) throw e;
  }
  try {
    const current = await files.readText(BOOT_PATH);
    if (hasWifiBootBlock(current)) await files.writeFile(BOOT_PATH, removeWifiBootBlock(current), { verify: true });
  } catch (e) {
    if (!(e instanceof FileOpError && e.code === 'not-found')) throw e;
  }
}
