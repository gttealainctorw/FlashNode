// Dev-only harness: renders AiSettings, ExplainSerial and ProjectAssistant with a fake provider (no network).
// Query: ?view=settings|serial|assistant|all  &theme=dark|light  &lang=es|en  &flow=analyze|pins|generate|fix|convert|board
//        &err=quota|rate|auth|refusal|schema|network  &slow=1  &off=1
import '../../design/fonts.css';
import '../../design/tokens.css';
import '../../design/base.css';
import { mount } from 'svelte';
import { AuthError, NetworkError, QuotaError, RateLimitError, RefusalError, SchemaError, createFakeProvider, type ChatRequest, type FakeReply } from '../../lib/ai';
import type { Detection, RepoSnapshot } from '../../lib/contracts';
import { ai } from '../../state/ai.svelte';
import { i18n } from '../../state/i18n.svelte';
import { theme } from '../../state/theme.svelte';
import ToastHost from '../../design/ToastHost.svelte';
import AiSettings from '../settings/AiSettings.svelte';
import DemoPage from './DemoPage.svelte';

const q = new URLSearchParams(location.search);
theme.set(q.get('theme') === 'light' ? 'light' : 'dark');
theme.init();
i18n.set(q.get('lang') === 'en' ? 'en' : 'es');

const MAIN = ['from machine import Pin', 'import time', '', 'led = Pin(6, Pin.OUT)', 'btn = Pin(21, Pin.IN)', 'while True:', '    led.value(not led.value())', '    time.sleep(1)', '    print(undefined_name)', ''].join('\n');
const INO = '#include <Arduino.h>\n#include <DHT.h>\n#include <PubSubClient.h>\nvoid setup() { pinMode(2, OUTPUT); }\nvoid loop() { digitalWrite(2, HIGH); delay(500); digitalWrite(2, LOW); delay(500); }\n';
const snapshot: RepoSnapshot = {
  source: { type: 'paste', language: 'python' },
  files: [
    { path: 'main.py', size: MAIN.length, text: MAIN },
    { path: 'config.py', size: 30, text: 'SSID = "Casa"\nWIFI_PASSWORD = "clave-secreta-1234"\n' },
    { path: 'blink.ino', size: INO.length, text: INO },
    { path: 'README.md', size: 20, text: '# Demo\nParpadea un LED.' },
  ],
  readme: '# Demo\nParpadea un LED.',
};
const detection: Detection = { primary: 'micropython', kinds: ['micropython'], evidence: ['main.py usa machine.Pin', 'config.py con SSID'], entryFiles: ['main.py'], needsCompile: false };
const TRACE = "Traceback (most recent call last):\n  File \"main.py\", line 9, in <module>\nNameError: name 'undefined_name' isn't defined\n";
const SERIAL = [
  'ets Jul 29 2019 12:21:46',
  'rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)',
  'flash read err, 1000',
  'ets_main.c 371',
  "Guru Meditation Error: Core  0 panic'ed (LoadProhibited). Exception was unhandled.",
  'EXCVADDR: 0x00000000',
].join('\n');

const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(id);
      reject(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
    });
  });

const fail = q.get('err');
const errors: Record<string, Error> = {
  quota: new QuotaError('quota', 'free'),
  rate: new RateLimitError('rate', 'free', 8),
  auth: new AuthError('auth', 'free'),
  refusal: new RefusalError('refusal', 'free'),
  schema: new SchemaError('schema', []),
  network: new NetworkError('offline', 'free'),
};

const reply = async (req: ChatRequest): Promise<string | object | Error> => {
  await wait(q.get('slow') === '1' ? 3000 : 700, req.signal);
  if (fail && errors[fail]) return errors[fail]!;
  switch (req.schemaName) {
    case 'repo_analysis':
      return {
        summary: 'Parpadea un LED y lee un botón en una placa ESP32.',
        projectKind: 'micropython',
        targetEnv: 'esp32',
        configFields: [
          { key: 'SSID', label: 'Red Wi-Fi', description: 'Nombre de la red', secret: false, default: 'Casa', file: 'config.py' },
          { key: 'WIFI_PASSWORD', label: 'Clave Wi-Fi', description: 'Contraseña de la red', secret: true, file: 'config.py' },
          { key: 'FANTASMA', label: 'No existe', description: 'x', secret: false, file: 'nada.py' },
        ],
        pinUses: [{ file: 'main.py', line: 4, gpio: 6, purpose: 'LED' }],
        steps: ['Sube main.py y config.py', 'Rellena la red Wi-Fi'],
        warnings: [],
        confidence: 0.82,
      };
    case 'pin_edits':
      return {
        edits: [{ file: 'main.py', rationale: 'GPIO6 lo usa la flash: se mueve el LED al GPIO4.', hunks: [{ startLine: 4, remove: ['led = Pin(6, Pin.OUT)'], add: ['led = Pin(4, Pin.OUT)'] }], newPins: [{ gpio: 4, purpose: 'LED' }] }],
        notes: [],
        confidence: 0.9,
      };
    case 'micropython_project':
      return {
        files: [{ path: 'main.py', content: 'from machine import Pin\nimport time\nled = Pin(4, Pin.OUT)\nwhile True:\n    led.value(not led.value())\n    time.sleep(1)\n' }],
        explanation: 'Parpadea el LED del GPIO4 cada segundo.',
        pinsUsed: [{ gpio: 4, purpose: 'LED' }],
        confidence: 0.9,
      };
    case 'fix_proposal':
      return {
        explanation: 'print(undefined_name) usa una variable que no existe; se imprime el estado del LED.',
        edits: [{ file: 'main.py', rationale: 'Variable inexistente', hunks: [{ startLine: 9, remove: ['    print(undefined_name)'], add: ['    print(led.value())'] }] }],
        newFiles: [],
        confidence: 0.85,
      };
    case 'arduino_to_micropython':
      return {
        files: [{ path: 'main.py', content: 'from machine import Pin\nimport time\nled = Pin(2, Pin.OUT)\nwhile True:\n    led.value(1)\n    time.sleep_ms(500)\n    led.value(0)\n    time.sleep_ms(500)\n' }],
        explanation: 'Parpadeo equivalente.',
        mapping: [{ arduino: 'delay(500)', micropython: 'time.sleep_ms(500)' }],
        untranslated: ['Callbacks de PubSubClient'],
        pinsUsed: [{ gpio: 2, purpose: 'LED' }],
        confidence: 0.7,
      };
    case 'board_identification':
      return {
        candidates: [
          { boardName: 'ESP32-DevKitC V4', chip: 'ESP32', confidence: 0.86, evidence: ['"ESP32-WROOM-32" en el módulo'], pinLabels: ['EN', 'VP', 'VN', 'D34'] },
          { boardName: 'NodeMCU-32S', chip: 'ESP32', confidence: 0.4, evidence: ['Forma de la placa'] },
        ],
        visibleText: ['ESP32-WROOM-32'],
        notes: [],
      };
    case 'serial_explanation':
      return { explanation: 'La placa no consigue leer la flash al arrancar y luego falla al leer memoria.', likelyCauses: ['Cable USB de mala calidad', 'Firmware corrupto'], steps: ['Vuelve a grabar el firmware', 'Prueba otro cable'], confidence: 0.8 };
    default:
      return 'ok';
  }
};

const view = q.get('view') ?? 'all';
const fake = createFakeProvider([reply as FakeReply], { chunkSize: 24 });
if (view !== 'settings') ai.useTestSender(fake.send, 'free');
if (q.get('off') === '1') ai.setOff(true);

const target = document.getElementById('demo');
if (!target) throw new Error('#demo missing');
mount(DemoPage, { target, props: { view, flow: q.get('flow') ?? 'analyze', snapshot, detection, trace: TRACE, serial: SERIAL, settings: AiSettings } });
mount(ToastHost, { target: document.body, props: { dismissLabel: 'Cerrar' } });
