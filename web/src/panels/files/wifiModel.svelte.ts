/**
 * Wi-Fi card: scan, pick a network, test the connection, save it on the board. Two back ends:
 *  - MicroPython REPL (`scanWifi`, `testWifiConnection`, `saveWifiConfig`);
 *  - Improv Wi-Fi serial, when the board answered to Improv instead of MicroPython (`ImprovClient`).
 *
 * The password lives only in `password` (cleared after saving or when the card is left). It is never written to the
 * session log, a toast or an error message; the log only says "Wi-Fi saved for <ssid>".
 */
import {
  clearWifiConfig,
  describeMpyError,
  hasWifiBootBlock,
  isAbort,
  saveWifiConfig,
  scanWifi,
  testWifiConnection,
  WIFI_CONFIG_PATH,
  BOOT_PATH,
  type MpyProblem,
  type WifiAuth,
  type WifiConnectResult,
} from '../../lib/mpy';
import { toasts } from '../../design/toast.svelte';
import { t } from '../../state/i18n.svelte';
import type { MpyController } from '../../state/mpy.svelte';

export interface NetworkRow {
  readonly ssid: string;
  readonly rssi: number;
  readonly secure: boolean;
  readonly auth?: WifiAuth;
  readonly channel?: number;
}

export type WifiTest = { readonly state: 'idle' } | { readonly state: 'running' } | { readonly state: 'done'; readonly result: WifiConnectResult };

export class WifiModel {
  networks = $state<NetworkRow[]>([]);
  scanned = $state(false);
  scanning = $state(false);
  ssid = $state('');
  password = $state('');
  autoConnect = $state(true);
  test = $state<WifiTest>({ state: 'idle' });
  saving = $state(false);
  /** Network already saved on the board (`/wifi.json`), name only. */
  savedSsid = $state<string | undefined>(undefined);
  problem = $state<MpyProblem | undefined>(undefined);
  /** Improv: the device-provided page after provisioning, shown as text (never opened automatically). */
  improvUrl = $state<string | undefined>(undefined);
  improvDone = $state(false);

  constructor(readonly mpy: MpyController) {}

  get viaImprov(): boolean {
    return this.mpy.mode === 'improv';
  }

  get busy(): boolean {
    return this.scanning || this.test.state === 'running' || this.saving;
  }

  get secure(): boolean {
    const n = this.networks.find((x) => x.ssid === this.ssid);
    return n ? n.secure : true;
  }

  get canTest(): boolean {
    return this.ssid.trim() !== '' && !this.busy;
  }

  forgetPassword(): void {
    this.password = '';
  }

  select(ssid: string): void {
    this.ssid = ssid;
    this.password = '';
    this.test = { state: 'idle' };
    this.problem = undefined;
  }

  async loadSaved(): Promise<void> {
    if (this.viaImprov) return;
    try {
      this.savedSsid = await this.mpy.use(async ({ files }) => {
        if (!(await files.exists(WIFI_CONFIG_PATH))) return undefined;
        const parsed: unknown = JSON.parse(await files.readText(WIFI_CONFIG_PATH));
        const ssid = parsed !== null && typeof parsed === 'object' ? (parsed as { ssid?: unknown }).ssid : undefined;
        return typeof ssid === 'string' ? ssid : undefined;
      });
    } catch {
      this.savedSsid = undefined;
    }
  }

  async scan(): Promise<void> {
    if (this.busy) return;
    this.scanning = true;
    this.problem = undefined;
    try {
      if (this.viaImprov) {
        const found = await this.mpy.useImprov(({ client }) => client.scan());
        this.networks = found.map((n) => ({ ssid: n.ssid, rssi: n.rssi, secure: n.secure }));
      } else {
        const found = await this.mpy.use(({ repl }) => scanWifi(repl));
        this.networks = found.map((n) => ({ ssid: n.ssid, rssi: n.rssi, secure: n.secure, auth: n.auth, channel: n.channel }));
      }
      this.scanned = true;
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    } finally {
      this.scanning = false;
    }
  }

  async runTest(): Promise<void> {
    if (!this.canTest || this.viaImprov) return;
    this.test = { state: 'running' };
    this.problem = undefined;
    try {
      const result = await this.mpy.use(({ repl }) => testWifiConnection(repl, { ssid: this.ssid.trim(), password: this.password }));
      this.test = { state: 'done', result };
      this.mpy.session.log.info(`[wifi] test for "${this.ssid.trim()}": ${result.ok ? 'connected' : result.reason}`);
    } catch (e) {
      this.test = { state: 'idle' };
      if (!isAbort(e)) this.problem = describeMpyError(e);
    }
  }

  async save(): Promise<void> {
    if (!this.canTest) return;
    this.saving = true;
    this.problem = undefined;
    const ssid = this.ssid.trim();
    try {
      if (this.viaImprov) {
        const out = await this.mpy.useImprov(({ client }) => client.provision(ssid, this.password));
        this.improvUrl = out.url;
        this.improvDone = true;
        this.mpy.session.log.info(`[wifi] Improv: board provisioned for "${ssid}"`);
      } else {
        await this.mpy.use(({ files }) => saveWifiConfig(files, ssid, this.password, { autoConnect: this.autoConnect }));
        this.savedSsid = ssid;
        this.mpy.session.log.info(`[wifi] saved for "${ssid}"${this.autoConnect ? ' with boot.py auto-connect' : ''}`);
      }
      toasts.push(t('mpy.wifi.saved', { ssid }), 'ok');
      this.password = '';
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    } finally {
      this.saving = false;
    }
  }

  async forget(): Promise<void> {
    if (this.busy || this.viaImprov) return;
    this.saving = true;
    this.problem = undefined;
    try {
      await this.mpy.use(({ files }) => clearWifiConfig(files));
      this.savedSsid = undefined;
      this.mpy.session.log.info('[wifi] saved network removed');
      toasts.push(t('mpy.wifi.forgotten'), 'ok');
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    } finally {
      this.saving = false;
    }
  }
}

/** Mentioned in the UI so the user knows exactly which files are touched. */
export const WIFI_FILES = `${WIFI_CONFIG_PATH}, ${BOOT_PATH}`;
export { hasWifiBootBlock };

const models = new WeakMap<MpyController, WifiModel>();

export function wifiFor(mpy: MpyController): WifiModel {
  let m = models.get(mpy);
  if (!m) {
    m = new WifiModel(mpy);
    models.set(mpy, m);
  }
  return m;
}
