# lib/pins: sources and open points

Everything in `data.ts` and `boards.ts` comes from the pages below, read while writing this module. Facts we could
not confirm against an official page are listed in the chip's `verify` array (`ChipPins.verify`, surfaced as
`PinInfo.verify`) and in `BoardInfo.verify`. Nothing was copied from a datasheet PDF (the PDFs could not be read
reliably from the tooling), so strapping *roles* for the newer chips are summaries of the ESP-IDF and esptool pages.

## Official documents used

GPIO summary per chip (valid GPIOs, input-only, strapping list, flash/PSRAM pins, USB, JTAG, ADC/touch/DAC maps):

- ESP32: https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/peripherals/gpio.html
- ESP32-S2: https://docs.espressif.com/projects/esp-idf/en/stable/esp32s2/api-reference/peripherals/gpio.html
- ESP32-S3: https://docs.espressif.com/projects/esp-idf/en/stable/esp32s3/api-reference/peripherals/gpio.html
- ESP32-C3: https://docs.espressif.com/projects/esp-idf/en/stable/esp32c3/api-reference/peripherals/gpio.html
- ESP32-C6: https://docs.espressif.com/projects/esp-idf/en/stable/esp32c6/api-reference/peripherals/gpio.html
- ESP32-H2: https://docs.espressif.com/projects/esp-idf/en/stable/esp32h2/api-reference/peripherals/gpio.html
- ESP32-C5: https://docs.espressif.com/projects/esp-idf/en/stable/esp32c5/api-reference/peripherals/gpio.html
- ESP32-P4: https://docs.espressif.com/projects/esp-idf/en/stable/esp32p4/api-reference/peripherals/gpio.html

Boot-mode strapping (which pins decide download mode):

- esptool, "Boot Mode Selection" per chip: https://docs.espressif.com/projects/esptool/en/latest/esp32/advanced-topics/boot-mode-selection.html
  (same page under `/esp32s2/`, `/esp32s3/`, `/esp32c3/`, `/esp32c6/`, `/esp32h2/`, `/esp32c5/`, `/esp32p4/`).
  Confirms: ESP32 GPIO0 (+ GPIO2, GPIO12, GPIO15); S2/S3 GPIO0 + GPIO46; C3/C6/H2 GPIO9 + GPIO8; C5 GPIO28 + GPIO27; P4 GPIO35 + GPIO36.

Boards (LED / button):

- ESP32-S3-DevKitC-1 v1.0 (RGB on GPIO48) and v1.1 (RGB on GPIO38): https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.0.html and `user_guide_v1.1.html`
- ESP32-C3-DevKitM-1 (RGB GPIO8, BOOT GPIO9): https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32c3/esp32-c3-devkitm-1/user_guide.html
- ESP32-C6-DevKitC-1 (RGB GPIO8): https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32c6/esp32-c6-devkitc-1/user_guide.html
- ESP32-H2-DevKitM-1 (RGB GPIO8, BOOT GPIO9): https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32h2/esp32-h2-devkitm-1/user_guide.html
- ESP32-C5-DevKitC-1 (RGB GPIO27): https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32c5/esp32-c5-devkitc-1/user_guide.html

Default I2C/SPI/UART pins quoted as "Arduino" come from the Arduino-ESP32 core variant files
(`variants/<board>/pins_arduino.h`, https://github.com/espressif/arduino-esp32). Only the classic ESP32 (I2C 21/22,
SPI 18/23/19/5, UART2 17/16), S3 (I2C 8/9, SPI 12/11/13/10) and C3 (I2C 8/9, SPI 4/6/5/7) values are used with
confidence; the rest are marked in `verify`.

## Community sources (marked `verify: true` in boards.ts)

- ESP32 DOIT DevKit V1 (LED GPIO2), LOLIN S2 mini (LED GPIO15), ESP32-C3 SuperMini (LED GPIO8 active-low, BOOT GPIO9),
  Seeed XIAO ESP32S3 (LED GPIO21 active-low) and XIAO ESP32C3 (LED GPIO10): vendor wikis / community pinouts, not re-checked here.
  ESP32-S2-Saola-1 (RGB GPIO18, revision dependent): Arduino-ESP32 board docs.

## VERIFY list (not confirmed against an official page)

- ESP32: GPIO5 strapping role text; DAC numbering.
- ESP32-S2: Arduino default SPI pins; USB D-/D+ assignment (GPIO19/20); strapping role texts.
- ESP32-S3: GPIO33/34 are only taken by octal PSRAM/flash on some modules (treated as "maybe"); GPIO3 strapping role text.
- ESP32-C3: JTAG pad numbers; Arduino default SPI pins.
- ESP32-C6: strapping roles of GPIO4/5/15; JTAG pads; Arduino default I2C/SPI; SiP variants do not expose GPIO10-11 and GPIO24-30.
- ESP32-H2: valid GPIO list for SiP variants; JTAG pads; USB D-/D+ order; strapping roles; UART0 pins; no verified Arduino/MicroPython defaults.
- ESP32-C5: MTMS/MTDI GPIO numbers (assumed GPIO2/GPIO3); JTAG pads; USB D-/D+ order; UART0 pins; GPIO16-22 are flash AND PSRAM per ESP-IDF; no verified defaults.
- ESP32-P4: strapping list (GPIO34-38) and roles of 34/37/38; flash/PSRAM use dedicated pads and are not documented per pin; JTAG pads; UART0 pins; USB order; no verified defaults.
- Boards flagged `verify: true` in `boards.ts`.
- MicroPython default pins are not included (no verified source was consulted).

## Behaviour notes

- Unknown context is treated conservatively: PSRAM pins of the ESP32 / S3 report `psram_maybe` (info on ESP32, warning on S3), never silently "ok".
- `error` is reserved for things that cannot work (nonexistent GPIO, flash pins, PSRAM/octal pins when the module is known to have them, input-only pin used as output).
- `pinValidatorFor` maps `error -> error`, `warn -> warn`, `info -> ok` for the AI layer.
- Unsupported chips (ESP8266, C2, ...) are ignored by the validators rather than guessed.
