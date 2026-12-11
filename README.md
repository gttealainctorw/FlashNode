# FlashNode

**FlashNode is an open-source tool for detecting ESP32 boards and flashing
firmware onto them — the official MicroPython build or your own.** It comes as
a Windows desktop application and as **FlashNode Web**
(**https://flashnode.pages.dev**), which flashes straight from Chrome or Edge with
nothing to install and, since 3.0, does more than the desktop app. Plug in a board,
pick the firmware, press *Flash*: FlashNode identifies the chip, checks that the
image really belongs on it, erases, writes, verifies and resets the board.

[![Latest release](https://img.shields.io/github/v/release/gttealainctorw/FlashNode?label=download&color=4F8CFF)](https://github.com/gttealainctorw/FlashNode/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE.txt)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64%20%7C%20Chrome%2FEdge-lightgrey)

## What is FlashNode?

Putting firmware on an ESP32 normally means installing Python, installing
`esptool`, finding the right image and offset for your chip, and typing the
right commands — and repeating that for every board. FlashNode wraps that
workflow:

1. **Detect** the boards connected over USB (serial ports are scanned every two seconds).
2. **Identify** the exact chip (`ESP32`, `ESP32-S3`, …) plus its MAC address, flash size and USB bridge.
3. **Choose** the official MicroPython image or **your own firmware** (a `.bin`, or an ESP-IDF / PlatformIO build folder).
4. **Validate** before touching the board: SHA-256 for catalog images; image header, target chip, offsets and size for your own.
5. Optionally **back up** the current flash, then **erase** and **write** (up to three boards in parallel).
6. **Verify** the written data (esptool hash check) and **reset** the board.

It is aimed at makers, educators and small teams who need to (re)flash ESP32
boards quickly and reliably — for example preparing a batch of boards for a
workshop.

## What's new in 3.0

* **FlashNode Web, rebuilt** (Svelte 5 + TypeScript) with a 3D board stage and a
  technical "instrument" look (graphite and datasheet themes, IBM Plex type).
* **From a GitHub link to a working board**: paste a repository, ZIP, folder or
  code; FlashNode detects release binaries, ESP Web Tools manifests, build
  folders, MicroPython, CircuitPython, Arduino, PlatformIO and ESP-IDF projects,
  checks pins for the chip and flashes or uploads it.
* **MicroPython files** (raw REPL), `mip` packages, Wi-Fi and Improv setup,
  **board self-test** with a printable certificate, fake-flash detection.
* **Classroom**: recipes, several boards at once, share links and QR, labels,
  flash history by MAC and backup restore.
* **Bring your own AI key** (optional): Z.ai GLM-4.7-Flash is suggested first
  because its key is free; *Probar sin clave* needs no key at all; SiliconFlow,
  Qwen, OpenRouter, Gemini, Groq, Cerebras, Mistral, DeepSeek, Claude and local
  Ollama / LM Studio also work. Secrets are masked before anything is sent and
  every AI answer is validated and shown before it is applied.
* **Desktop refresh**: isometric board illustration, IBM Plex fonts, new icons
  and theme.

## What's new in 2.0

* **Flash your own firmware**: a single `.bin` (with a suggested offset) or a
  whole ESP-IDF / PlatformIO `build/` folder through its `flasher_args.json`.
* **Safety gate**: an image built for another chip (e.g. an ESP32 image on an
  ESP32-S3) is refused before anything is written; so are overlapping parts,
  parts beyond the board's flash and files that changed after you picked them.
* **Verified downloads**: MicroPython images are checked against a pinned
  SHA-256, downloaded atomically and re-checked before every use.
* **FlashNode Web**: the same workflow in the browser (Web Serial + esptool-js),
  with a serial monitor / REPL, Spanish and English, offline support.
* **New desktop UI**: firmware panel, light and dark themes, richer device rows
  (MAC, flash size, USB bridge, stage indicator), notifications, *Stop* button,
  selectable write speed with automatic fallback, flash backup, *Workshop mode*
  and CSV job reports.
* **Fix**: ESP32-S2 MicroPython images are now written at 0x1000 (1.0 used 0x0,
  where the S2 ROM does not look for the bootloader).

See [RELEASE_NOTES.md](RELEASE_NOTES.md) for the full list.

## Features

* Automatic serial-port scanning and exact chip identification (unknown or
  unsupported chips are shown as such and are never flashed with the wrong image).
* Board details: MAC address, flash size, chip revision and features, USB bridge.
* **Firmware sources**
  * *MicroPython (official)*: the generic build for the detected chip,
    downloaded once, SHA-256 verified and cached.
  * *Custom firmware*: a `.bin` file (merged image, bootloader-first image or
    application image — the offset is suggested from the image itself) or an
    ESP-IDF / PlatformIO build folder (`flasher_args.json`).
* **Validation before writing**: ESP image header, target chip from the image
  header vs. the detected chip, 4 KiB alignment, overlaps, flash size, 16 MiB
  limit, and a re-hash of every file right before the write.
* Options: write speed (115200 / 460800 / 921600 baud, falling back to 115200
  if the fast link fails), *Erase flash first*, *Back up current flash first*
  (the whole flash is read to a file before anything is erased).
* **Stop** a running job at any time; interrupted boards are marked *Cancelled*.
* **Workshop mode**: boards you plug in after switching it on are flashed
  automatically, once each (it is never restored on restart — switch it on
  deliberately in each session).
* Erase → write → verify → reset in one job; per-device stage indicator and
  progress, overall progress, final summary; up to three boards in parallel.
* Console with esptool's full output; **Export log** (`.txt`) and **Export
  report** (`.csv`: port, chip, MAC, firmware, SHA-256, offsets, baud, result).
* Clear error categories: *Port busy*, *Port not found*, *No response*,
  *Unknown chip*, *Unsupported*, *Incompatible firmware*, *Cancelled*.
* Light and dark themes (WCAG AA contrast), keyboard navigable, native Windows installer.

## FlashNode Web

The browser version lives in [`web/`](web/) and is published at
**https://flashnode.pages.dev**. Flashing, files and tests run in the browser and
talk to the board through the **Web Serial API**, so it needs **Chrome or Edge on
a desktop** and an HTTPS page (or `localhost`). Three small Cloudflare Pages
Functions handle what a static page cannot: downloading GitHub releases and
MicroPython packages (no CORS), relaying Z.ai requests and the keyless AI tier.
Feature list and architecture: [`web/README.md`](web/README.md).

* Connect → board card (chip, revision, features, MAC, flash size, USB bridge).
* MicroPython catalog (images served by the site itself, SHA-256 checked in
  the browser) or custom firmware: one or more `.bin` files with offsets, or a
  dropped ESP-IDF / PlatformIO build folder.
* The same safety gate as the desktop app (target chip, alignment, overlaps,
  flash size), erase option, write speed with fallback, progress, MD5 verify.
* Serial monitor / REPL right after flashing; Spanish and English; installable
  PWA that works offline once loaded; strict Content-Security-Policy, no
  third-party scripts.

It is designed to be hosted for free on **Cloudflare Pages** (automatic HTTPS,
a `*.pages.dev` address and an optional custom domain; Netlify also works).
Step-by-step instructions, in Spanish: [`web/DEPLOY.md`](web/DEPLOY.md).
Development commands: [`web/README.md`](web/README.md).

## Download

**Recommended:** download the Windows installer from the latest GitHub Release:

**<https://github.com/gttealainctorw/FlashNode/releases/latest>** → `FlashNode_Setup_2.0.0.exe`

A `SHA256SUMS.txt` file is attached to each release so you can verify the
download (`Get-FileHash FlashNode_Setup_2.0.0.exe -Algorithm SHA256` in
PowerShell).

You do **not** need Python, esptool or any other tool to use the installed
application.

## Installation

### Windows installer

1. Open the [latest release](https://github.com/gttealainctorw/FlashNode/releases/latest).
2. Download `FlashNode_Setup_2.0.0.exe`.
3. Run the installer. By default it installs for the current user only, so
   **no administrator rights are needed**; administrators can choose
   *Install for all users* instead.
4. Follow the wizard (optionally tick *Create a desktop shortcut*).
5. Launch **FlashNode** from the Start Menu.

Requirements: Windows 10 or 11, 64-bit, and the USB driver of your board
(CH340, CP210x, FTDI…; boards with a native USB connection need no driver).
Internet access is needed the first time a chip family is flashed with
MicroPython, to download the image; later flashes work offline. Custom firmware
never needs the network.

The installer and executable are not code-signed, so Windows SmartScreen may
show *"Windows protected your PC"* on first run — choose *More info → Run
anyway*. Upgrading is done by running the newer installer over the old
version; uninstalling is done from *Settings → Apps*.

### From source

See [Build From Source](#build-from-source).

## How to Use

1. Connect the ESP32 board(s) over USB.
2. Open FlashNode. Within two seconds each serial port appears in the device
   list and is identified; **Ready** means the chip can be flashed with the
   selected firmware.
3. In the **Firmware** panel choose *MicroPython (official)* or *Custom
   firmware* (*Choose .bin…* or *Choose build folder…*). For a single `.bin`,
   check the suggested offset. Rows whose chip does not match a custom image
   show *Incompatible firmware* and cannot be selected.
4. Pick the options: write speed, *Erase flash first*, *Back up current flash
   first*.
5. Tick the boards you want (or *Select all*) and press **Flash N devices**.
   Press **Stop** to cancel.
6. Watch the row: *Connecting → (Backing up) → Erasing → Writing → Flashing
   n % → Done*. The console keeps esptool's own output.
7. When the job finishes each board is reset into its new firmware. For
   MicroPython, connect a serial terminal at 115200 baud to reach the REPL
   (`>>>`) — or use the monitor in FlashNode Web.

What to expect:

* **Detection** takes about a second per board. *Port busy* means another
  program (serial monitor, IDE) has the port open — close it and press *Rescan*.
* **Erasing** takes a few seconds; the bar is indeterminate during this phase.
* **Writing** at 115200 baud takes about two minutes for the 1.7 MB ESP32
  MicroPython image; 460800 or 921600 baud is several times faster on most
  USB-serial adapters (FlashNode falls back to 115200 if the fast link fails).
* **Verification** happens inside esptool (*Hash of data verified* in the console).
* **Errors** turn the row red with a short reason; the console keeps the full
  esptool message. A board interrupted mid-write is recoverable — flash it again.

## Security

* **Nothing unverified is written.** Catalog images must match a pinned SHA-256
  (ESP32, ESP32-C3) or the hash recorded on their first download
  (*trust-on-first-use*, ESP32-S2/S3, flagged in amber in the UI until pinned).
  Downloads are HTTPS-only (redirects to `http://` are refused), size-capped,
  written to a `.part` file and moved into place only after verification;
  cached images are re-hashed before every use.
* **Custom firmware** must be a valid ESP image whose header names the detected
  chip; parts must be aligned, must not overlap and must fit in the board's
  flash; every file is re-hashed right before the write. Build folders cannot
  reference files outside themselves (`..`, absolute paths).
* esptool always runs in a child process with an argument list (no shell);
  serial port names are checked against an allowlist.
* On Windows the process restricts its DLL search path to the application
  folder and System32.
* CSV reports neutralise spreadsheet formulas (`=`, `+`, `-`, `@`).
* FlashNode Web ships a strict Content-Security-Policy, loads nothing from third
  parties and never accepts a firmware URL from the address bar.

Found a vulnerability? Please report it privately by email (see *Feedback and
Contact*) rather than in a public issue.

## Supported Hardware

| Chip | MicroPython image written | Status |
|------|------------------|-----------------|
| ESP32 | MicroPython v1.24.0 `ESP32_GENERIC` @ 0x1000 | **Physically validated** in 1.0.0 (ESP32-D0WD-V3, CH340 USB-serial adapter) |
| ESP32-S2 | MicroPython v1.24.0 `ESP32_GENERIC_S2` @ 0x1000 | Supported by the code path, **not physically validated** |
| ESP32-S3 | MicroPython v1.24.0 `ESP32_GENERIC_S3` @ 0x0 | Supported by the code path, **not physically validated** |
| ESP32-C3 | MicroPython v1.24.0 `ESP32_GENERIC_C3` @ 0x0 | Supported by the code path, **not physically validated** |

Physical validation for 1.0.0 was completed on **ESP32-D0WD-V3** hardware
(4 MB flash) through a **CH340** USB-to-serial interface: detection, full erase
+ write of MicroPython v1.24.0, verification, reset and boot into the REPL,
repeated flashing, port-busy handling and recovery after an interrupted write.
**The 2.0 features (custom firmware, backup, fast baud rates, cancel, board
details, FlashNode Web) have been tested with automated tests and simulated
boards only — reports from real hardware are very welcome** (see *Feedback and
Contact*).

**Custom firmware** can target any chip esptool supports (ESP32-C2, C5, C6,
C61, H2, P4…), as long as the image header names the detected chip.
**MicroPython from the catalog** is offered only for the four chips above; other
detected chips are shown as *Unsupported* in that mode. Adding one is a catalog
entry in `app/firmware.py` (URL + SHA-256) and an offset in `app/chips.py`.

## Build From Source

Requirements: Python **3.13**, Windows. Tested with Python 3.13.12, PySide6
6.11.0, esptool 5.2.0, pyserial 3.5, requests 2.33.1, PyInstaller 6.19.0 and
Inno Setup 6.

```
git clone https://github.com/gttealainctorw/FlashNode.git
cd FlashNode
py -3.13 -m pip install -r requirements.txt
py -3.13 -m app.main
```

Release build (one-folder PyInstaller bundle + Inno Setup installer + checksums):

```
py -3.13 -m pip install -r requirements-build.txt
py -3.13 tools\build_release.py
```

Output: `dist\FlashNode\` (the application folder) and
`release\FlashNode_Setup_<version>.exe` + `release\SHA256SUMS.txt`. Inno Setup 6
must be installed (`ISCC.exe` is looked up in the usual locations); pass
`--no-installer` to build only the application folder. The version is taken
from `version.json` and written into the executable's version resource, which
the installer reads — edit `version.json` only.

FlashNode Web (Node 22):

```
cd web
npm ci
npm run dev          # development server
npm test             # unit tests
npm run build        # downloads + verifies the MicroPython images, then builds dist/
```

## Development

```
app/
├── main.py             entry point; also dispatches the `--esptool` helper mode
├── controller.py       UI ↔ backend: scanning, identification, jobs, cancel, workshop mode, reports
├── workers.py          QThread workers wrapping the blocking backend calls
├── flasher.py          detect_ports() and flash(): detect → firmware → backup → erase → write
├── firmware.py         MicroPython catalog, verified download & cache (pinned SHA-256 / TOFU)
├── firmware_image.py   ESP image header parser and validator (pure Python)
├── firmware_source.py  FirmwarePlan: catalog / single .bin / build folder; validate_plan() safety gate
├── detect_chip.py      deterministic chip identification + board details (MAC, flash size…)
├── chips.py            chip table: esptool names, labels, image chip ids, bootloader/firmware offsets
├── esptool_helper.py   child-process entry point running esptool in-process
├── toolchain.py        launches the helper (sys.executable / frozen self-launch), cancellation
├── ports.py            serial port enumeration and name allowlist
├── settings.py         persistent preferences (validated JSON)
├── report.py           CSV job report and log export
├── security.py         process hardening (DLL search path)
├── updater.py          optional version check (HTTPS manifest, validated; off by default)
├── paths.py            bundled-resource vs. user-data locations (dev / frozen)
├── config.py           tunables: scan interval, console size, update URL…
└── ui/                 theme (design tokens → stylesheet, light/dark), icons, components, views
web/                    FlashNode Web (Vite + TypeScript + esptool-js), see web/README.md
tests/                  unittest suite + esptool output fixtures + synthetic image builders
tools/build_release.py  release pipeline
FlashNode.spec          PyInstaller configuration
installer.iss           Inno Setup script
```

How esptool is run: FlashNode never calls a system-wide Python or esptool.
Every operation runs in a child process executing `app/esptool_helper.py` —
with the current interpreter from source, or as `FlashNode.exe --esptool …`
when packaged (the executable re-launches itself). The helper imports esptool,
reports write progress through esptool's own logger hook (`@@PROGRESS n`),
identifies chips through `detect_chip()` (`@@CHIP <name>`, plus `@@MAC`,
`@@FLASH_SIZE`, … for board details) and classifies failures
(`@@ERROR <kind> <message>`). Worker signals must be connected to methods of
QObjects living in the UI thread (see the note in `workers.py`).

`FlashNode.exe --esptool self-test > selftest.txt` checks that the bundled
helper can be started from an installed copy.

## Testing

```
py -3.13 -m unittest discover -s tests -t . -v
```

311 tests, no extra dependencies, no hardware needed: chip identification
against real esptool output fixtures, image parsing and the custom-firmware
safety gate on synthetic images, verified downloads against fake servers
(hash mismatch, redirects, size limits, retries, concurrent downloads), the
flashing sequence over a replayed helper (backup, fallback baud rate,
cancellation, multi-part progress), workers, the controller driving the real
window with a fake backend (cancel, workshop mode, pre-checks, exports,
settings), UI components and both themes' contrast, the updater, and the real
helper process. FlashNode Web has its own suite (`cd web && npm test`, 110
tests). Hardware validation is a separate, manual layer (see *Supported
Hardware*).

## Open Source

FlashNode is open-source software released under the **MIT License** (see
[LICENSE.txt](LICENSE.txt)). The complete source code is public in this
repository: anyone can read exactly how boards are detected and flashed, build
the application themselves, adapt it, and contribute improvements. The
packaged installer on the Releases page is built from this source with the
scripts in the repository.

## Contributing

Contributions of every kind are welcome:

* bug reports and feature suggestions (GitHub Issues),
* testing on real hardware — especially ESP32-S2, S3, C3 and the 2.0 features,
* pinning the SHA-256 of the ESP32-S2/S3 MicroPython images,
* support for more chips and firmware (catalog entry + offset),
* documentation, UI/UX and accessibility improvements,
* automated tests.

Simple workflow: **fork → create a branch → make your change → run the tests
(`py -3.13 -m unittest discover -s tests -t .`, and `npm test` in `web/`) →
commit → open a pull request.** Please keep pull requests focused and describe
what you tested (and on which hardware, if any). See [CONTRIBUTING.md](CONTRIBUTING.md).

## Feedback and Contact

Suggestions, feedback, bug reports, ideas for improvement, results from other
boards and collaboration proposals are all welcome — FlashNode is meant to grow
with its users.

* GitHub Issues: <https://github.com/gttealainctorw/FlashNode/issues>
* Email: **carlosaalain@gmail.com**

## License

MIT License — see [LICENSE.txt](LICENSE.txt). MicroPython firmware images are
downloaded from micropython.org and are distributed under their own MIT License;
esptool is licensed under GPL-2.0-or-later and is bundled unmodified;
esptool-js (used by FlashNode Web) is licensed under Apache-2.0.

## Known Limitations

* Only ESP32 (D0WD-V3) was physically validated (in 1.0.0). ESP32-S2/S3/C3 and
  all 2.0 and 3.0 features were tested with automated tests and simulated boards
  only.
* The keyless AI tier (*Probar sin clave*) shares one daily Workers AI allowance
  and allows 40 requests per IP per day; for regular use, add your own free key.
* Unsigned executable and installer (SmartScreen warning on first run).
* The optional update check is disabled until a manifest URL is configured in
  `app/config.py`.
* The desktop app is Windows only (PySide6 and pyserial are cross-platform, but
  packaging and testing were done on Windows). FlashNode Web needs Chrome or
  Edge on a desktop (Web Serial); Firefox, Safari and mobile browsers are not
  supported.
