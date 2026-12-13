/**
 * Fixed API vocabularies for the editor's autocompletion: names only (modules, classes, functions, constants),
 * never pin numbers or other board data. Words already in the file are offered too (see setup.ts).
 */
import type { EditorLang } from './languages';

export type CompletionKind = 'module' | 'class' | 'function' | 'constant' | 'keyword';

export interface ApiWord {
  readonly label: string;
  readonly kind: CompletionKind;
  /** Short hint shown next to the label, e.g. the module a name belongs to. */
  readonly detail?: string;
}

const py = (kind: CompletionKind, detail: string | undefined, labels: string): ApiWord[] =>
  labels.split(/\s+/).filter(Boolean).map((label) => (detail ? { label, kind, detail } : { label, kind }));

/** MicroPython (ESP32 port) modules and their most used names. */
export const MICROPYTHON: readonly ApiWord[] = [
  ...py('module', undefined, 'machine time network esp esp32 neopixel dht onewire ds18x20 framebuf bluetooth socket select struct json binascii os sys gc math random asyncio ubinascii ujson uos utime uasyncio urequests requests ntptime webrepl micropython collections re io errno hashlib cryptolib deflate'),
  ...py('class', 'machine', 'Pin PWM ADC DAC I2C SoftI2C SPI SoftSPI UART Timer RTC WDT Signal TouchPad SDCard'),
  ...py('function', 'machine', 'reset soft_reset freq unique_id deepsleep lightsleep idle reset_cause wake_reason disable_irq enable_irq time_pulse_us'),
  ...py('constant', 'Pin', 'IN OUT OPEN_DRAIN PULL_UP PULL_DOWN IRQ_RISING IRQ_FALLING'),
  ...py('function', 'time', 'sleep sleep_ms sleep_us ticks_ms ticks_us ticks_diff ticks_add localtime mktime'),
  ...py('class', 'network', 'WLAN'),
  ...py('constant', 'network', 'STA_IF AP_IF'),
  ...py('function', 'WLAN', 'active connect disconnect isconnected ifconfig scan status config'),
  ...py('class', 'neopixel', 'NeoPixel'),
  ...py('class', 'dht', 'DHT11 DHT22'),
  ...py('class', 'esp32', 'NVS Partition RMT'),
  ...py('function', 'esp32', 'raw_temperature wake_on_ext0 wake_on_ext1'),
  ...py('function', 'asyncio', 'run create_task sleep_ms gather'),
  ...py('function', 'micropython', 'const mem_info schedule alloc_emergency_exception_buf'),
  ...py('keyword', undefined, 'async await'),
];

/** Arduino core and ESP32 Arduino core names. */
export const ARDUINO: readonly ApiWord[] = [
  ...py('function', 'Arduino', 'setup loop pinMode digitalWrite digitalRead analogRead analogReadResolution analogWrite analogReadMilliVolts delay delayMicroseconds millis micros attachInterrupt detachInterrupt tone noTone pulseIn map constrain random randomSeed'),
  ...py('constant', 'Arduino', 'HIGH LOW INPUT OUTPUT INPUT_PULLUP INPUT_PULLDOWN RISING FALLING CHANGE LED_BUILTIN'),
  ...py('class', 'Arduino', 'Serial Serial1 Serial2 Wire SPI WiFi WiFiClient WiFiServer HTTPClient Preferences String ESP'),
  ...py('function', 'Serial', 'begin print println printf available read readString readStringUntil write flush end'),
  ...py('function', 'WiFi', 'begin status localIP mode disconnect softAP scanNetworks setHostname'),
  ...py('constant', 'WiFi', 'WL_CONNECTED WIFI_STA WIFI_AP WIFI_AP_STA'),
  ...py('function', 'ESP', 'getChipModel getChipRevision getFlashChipSize getFreeHeap getPsramSize restart'),
  ...py('function', 'ESP-IDF', 'ledcAttach ledcWrite esp_deep_sleep_start esp_sleep_enable_timer_wakeup'),
  ...py('keyword', 'C++', 'include define ifdef ifndef endif'),
];

export function apiWords(lang: EditorLang): readonly ApiWord[] {
  if (lang === 'python') return MICROPYTHON;
  if (lang === 'cpp') return ARDUINO;
  return [];
}

/** Identifiers already used in the document, to offer them back (VS Code's "word based suggestions"). */
export function documentWords(text: string, exclude?: string, max = 400): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(/[A-Za-z_][A-Za-z0-9_]{2,}/g)) {
    if (m[0] === exclude) continue;
    seen.add(m[0]);
    if (seen.size >= max) break;
  }
  return [...seen];
}
