/** Onboard LED / button pins of a few very common boards. `verify` marks anything not on an official Espressif page. */
import type { BoardInfo, PinChip } from './types';

const ESP_DEVKITS = 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/';

export const BOARDS: readonly BoardInfo[] = [
  {
    id: 'esp32-devkitc-v4',
    name: 'ESP32-DevKitC V4',
    chip: 'ESP32',
    button: 0,
    notes: 'Only a power LED; no user LED.',
    verify: true,
    source: 'Espressif ESP32-DevKitC schematic (user LED absent: community-confirmed)',
  },
  {
    id: 'esp32-doit-devkit-v1',
    name: 'DOIT ESP32 DevKit V1 (and clones)',
    chip: 'ESP32',
    led: 2,
    button: 0,
    notes: 'Blue LED on GPIO2 (a strapping pin: keep it floating at reset).',
    verify: true,
    source: 'Community / vendor pinouts (Arduino-ESP32 `doitESP32devkitV1` variant: LED_BUILTIN 2)',
  },
  { id: 'esp32-s2-saola-1', name: 'ESP32-S2-Saola-1', chip: 'ESP32-S2', rgb: 18, button: 0, notes: 'RGB LED on GPIO18 (revision dependent).', verify: true, source: 'Arduino-ESP32 board docs (not re-checked against the Espressif user guide)' },
  { id: 'lolin-s2-mini', name: 'LOLIN S2 mini', chip: 'ESP32-S2', led: 15, button: 0, verify: true, source: 'Wemos/LOLIN S2 mini pinout (community)' },
  {
    id: 'esp32-s3-devkitc-1-v1.0',
    name: 'ESP32-S3-DevKitC-1 v1.0',
    chip: 'ESP32-S3',
    rgb: 48,
    button: 0,
    notes: 'WS2812 RGB LED on GPIO48 (v1.0). Native USB on GPIO19/20, UART bridge on GPIO43/44.',
    verify: false,
    source: ESP_DEVKITS + 'esp32s3/esp32-s3-devkitc-1/user_guide_v1.0.html',
  },
  {
    id: 'esp32-s3-devkitc-1-v1.1',
    name: 'ESP32-S3-DevKitC-1 v1.1',
    chip: 'ESP32-S3',
    rgb: 38,
    button: 0,
    notes: 'WS2812 RGB LED on GPIO38 (v1.1; v1.0 used GPIO48). Check the revision printed on the board.',
    verify: false,
    source: ESP_DEVKITS + 'esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html',
  },
  { id: 'xiao-esp32s3', name: 'Seeed XIAO ESP32S3', chip: 'ESP32-S3', led: 21, ledActiveLow: true, button: 0, verify: true, source: 'Seeed Studio wiki (not re-checked)' },
  { id: 'esp32-c3-devkitm-1', name: 'ESP32-C3-DevKitM-1', chip: 'ESP32-C3', rgb: 8, button: 9, notes: 'GPIO8 is also a strapping pin.', verify: false, source: ESP_DEVKITS + 'esp32c3/esp32-c3-devkitm-1/user_guide.html' },
  {
    id: 'esp32-c3-supermini',
    name: 'ESP32-C3 SuperMini (and clones)',
    chip: 'ESP32-C3',
    led: 8,
    ledActiveLow: true,
    button: 9,
    notes: 'Blue LED on GPIO8 (active LOW on most units). Clones differ: check the silkscreen. GPIO8/GPIO9 are strapping pins.',
    verify: true,
    source: 'Community pinouts (several agree); no official Espressif page for this third-party board',
  },
  { id: 'xiao-esp32c3', name: 'Seeed XIAO ESP32C3', chip: 'ESP32-C3', led: 10, button: 9, verify: true, source: 'Seeed Studio wiki (not re-checked)' },
  { id: 'esp32-c6-devkitc-1', name: 'ESP32-C6-DevKitC-1', chip: 'ESP32-C6', rgb: 8, button: 9, notes: 'GPIO8 is also a strapping pin.', verify: false, source: ESP_DEVKITS + 'esp32c6/esp32-c6-devkitc-1/user_guide.html (RGB LED: GPIO8)' },
  { id: 'esp32-h2-devkitm-1', name: 'ESP32-H2-DevKitM-1', chip: 'ESP32-H2', rgb: 8, button: 9, notes: 'GPIO8 and GPIO9 are strapping pins.', verify: false, source: ESP_DEVKITS + 'esp32h2/esp32-h2-devkitm-1/user_guide.html' },
  { id: 'esp32-c5-devkitc-1', name: 'ESP32-C5-DevKitC-1', chip: 'ESP32-C5', rgb: 27, notes: 'GPIO27 is also a strapping pin.', verify: false, source: ESP_DEVKITS + 'esp32c5/esp32-c5-devkitc-1/user_guide.html' },
];

export function boardsFor(chip: PinChip): BoardInfo[] {
  return BOARDS.filter((b) => b.chip === chip);
}

export function findBoard(id: string): BoardInfo | undefined {
  return BOARDS.find((b) => b.id === id);
}
