/**
 * Board test model: pins form (per-chip defaults), run, LED confirmation, certificate.
 * The test itself runs ON the board through the REPL (`runBoardTest`); nothing leaves the browser.
 */
import {
  buildCertificate,
  confirmLed,
  describeMpyError,
  isAbort,
  runBoardTest,
  skipLed,
  type BoardTestOptions,
  type BoardTestReport,
  type MpyProblem,
  type TestCertificate,
} from '../../lib/mpy';
import type { MpyController } from '../../state/mpy.svelte';
import { CUSTOM_LED, NO_LED, pinDefaultsFor, type LedPreset, type PinDefaults } from './defaults';

export type PinText = string;
export const MAX_GPIO = 48;

/** `''` -> undefined (not set), integer 0..48 -> number, anything else -> 'invalid'. */
export function parsePin(text: string): number | undefined | 'invalid' {
  const s = text.trim();
  if (s === '') return undefined;
  if (!/^\d{1,2}$/.test(s)) return 'invalid';
  const n = Number(s);
  return n <= MAX_GPIO ? n : 'invalid';
}

export class TestModel {
  sda = $state<PinText>('');
  scl = $state<PinText>('');
  preset = $state<string>(NO_LED.id);
  ledPin = $state<PinText>('');
  ledKind = $state<'gpio' | 'neopixel'>('gpio');
  activeLow = $state(false);
  wifi = $state(true);
  ble = $state(true);

  defaults = $state<PinDefaults>(pinDefaultsFor(undefined));
  running = $state(false);
  report = $state<BoardTestReport | undefined>(undefined);
  certificate = $state<TestCertificate | undefined>(undefined);
  problem = $state<MpyProblem | undefined>(undefined);
  /** The user declined to answer the LED question. */
  ledSkipped = $state(false);

  private chipFor: string | undefined;

  constructor(readonly mpy: MpyController) {}

  /** Loads the defaults of the chip once (and again if the chip changes). */
  initFor(chipName: string | undefined): void {
    if (this.chipFor === chipName) return;
    this.chipFor = chipName;
    const d = pinDefaultsFor(chipName);
    this.defaults = d;
    this.sda = d.sda === undefined ? '' : String(d.sda);
    this.scl = d.scl === undefined ? '' : String(d.scl);
    this.choosePreset(d.defaultPreset);
  }

  get presetList(): readonly LedPreset[] {
    return [NO_LED, ...this.defaults.presets, CUSTOM_LED];
  }

  get currentPreset(): LedPreset {
    return this.presetList.find((p) => p.id === this.preset) ?? NO_LED;
  }

  choosePreset(id: string): void {
    this.preset = id;
    const p = this.presetList.find((x) => x.id === id) ?? NO_LED;
    if (id === CUSTOM_LED.id) return;
    this.ledPin = p.pin === undefined ? '' : String(p.pin);
    this.ledKind = p.kind;
    this.activeLow = p.activeLow;
  }

  get sdaError(): boolean {
    return parsePin(this.sda) === 'invalid' || (parsePin(this.sda) === undefined) !== (parsePin(this.scl) === undefined);
  }
  get sclError(): boolean {
    return parsePin(this.scl) === 'invalid' || (parsePin(this.sda) === undefined) !== (parsePin(this.scl) === undefined);
  }
  get ledError(): boolean {
    return parsePin(this.ledPin) === 'invalid';
  }
  get valid(): boolean {
    return !this.sdaError && !this.sclError && !this.ledError;
  }

  get ledPending(): boolean {
    return this.report?.results.some((r) => r.needsConfirmation === true) ?? false;
  }

  private num(text: string): number | undefined {
    const v = parsePin(text);
    return v === 'invalid' ? undefined : v;
  }
  get sdaPin(): number | undefined {
    return this.num(this.sda);
  }
  get sclPin(): number | undefined {
    return this.num(this.scl);
  }
  get ledGpio(): number | undefined {
    return this.preset === NO_LED.id ? undefined : this.num(this.ledPin);
  }

  private options(): BoardTestOptions {
    const sda = parsePin(this.sda);
    const scl = parsePin(this.scl);
    const led = parsePin(this.ledPin);
    return {
      ...(typeof sda === 'number' && typeof scl === 'number' ? { sda, scl } : {}),
      ...(typeof led === 'number' ? { led: { pin: led, kind: this.ledKind, activeLow: this.activeLow } } : {}),
      wifi: this.wifi,
      ble: this.ble,
    };
  }

  async run(): Promise<void> {
    if (this.running || !this.valid) return;
    const session = this.mpy.session;
    this.running = true;
    this.problem = undefined;
    this.report = undefined;
    this.certificate = undefined;
    this.ledSkipped = false;
    try {
      const info = session.info;
      const report = await this.mpy.use(({ repl }) =>
        runBoardTest(repl, this.options(), {
          ...(info?.flashBytes ? { declaredFlashBytes: info.flashBytes } : {}),
          expectPsram: (info?.psramMB ?? 0) > 0,
        }),
      );
      this.report = report;
      session.log.info(`[test] board test finished: ${report.overall} (${report.counts.ok} ok, ${report.counts.warn} warn, ${report.counts.fail} fail, ${report.counts.skip} skipped)`);
      if (!report.results.some((r) => r.needsConfirmation)) this.issue();
    } catch (e) {
      if (!isAbort(e)) this.problem = describeMpyError(e);
    } finally {
      this.running = false;
    }
  }

  answerLed(answer: 'yes' | 'no' | 'skip'): void {
    if (!this.report) return;
    this.report = answer === 'skip' ? skipLed(this.report) : confirmLed(this.report, answer === 'yes');
    this.ledSkipped = answer === 'skip';
    this.issue();
  }

  /** Builds the certificate for the finished report. */
  private issue(): void {
    if (!this.report) return;
    const info = this.mpy.session.info;
    this.certificate = buildCertificate(this.report, { chip: info?.chipName ?? 'ESP32', mac: info?.mac });
  }

  reset(): void {
    this.report = undefined;
    this.certificate = undefined;
    this.problem = undefined;
    this.ledSkipped = false;
  }
}

const models = new WeakMap<MpyController, TestModel>();

export function testFor(mpy: MpyController): TestModel {
  let m = models.get(mpy);
  if (!m) {
    m = new TestModel(mpy);
    models.set(mpy, m);
  }
  return m;
}
