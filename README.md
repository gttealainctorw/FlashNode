<div align="center">

<a href="https://flashnode.pages.dev">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.webp">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/banner-light.webp">
    <img alt="FlashNode: flash ESP32 boards from your browser" src="docs/assets/banner-dark.webp" width="100%">
  </picture>
</a>

<p>
  <a href="https://flashnode.pages.dev"><b>Open the web app</b></a>
  &nbsp;·&nbsp;
  <a href="https://flashnode.pages.dev/?demo=esp32s3">Try it without a board</a>
  &nbsp;·&nbsp;
  <a href="https://youtu.be/oZS0Ac0IGLY">Watch the video</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/gttealainctorw/FlashNode/releases/latest">Download for Windows</a>
  &nbsp;·&nbsp;
  <a href="web/README.md">Docs</a>
  &nbsp;·&nbsp;
  <a href="RELEASE_NOTES.md">Release notes</a>
</p>

<p>
  <a href="https://flashnode.pages.dev"><img alt="Web app" src="https://img.shields.io/website?url=https%3A%2F%2Fflashnode.pages.dev&label=web%20app&up_message=online&up_color=DCBB72&down_color=FF7B72&style=flat-square&labelColor=1D2227"></a>
  <a href="https://github.com/gttealainctorw/FlashNode/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/gttealainctorw/FlashNode?label=release&color=FF6A2A&style=flat-square&labelColor=1D2227"></a>
  <a href="https://github.com/gttealainctorw/FlashNode/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/gttealainctorw/FlashNode/total?label=downloads&color=FF6A2A&style=flat-square&labelColor=1D2227"></a>
  <a href="LICENSE.txt"><img alt="MIT license" src="https://img.shields.io/github/license/gttealainctorw/FlashNode?color=9CC4EC&style=flat-square&labelColor=1D2227"></a>
  <img alt="Runs on Chrome, Edge, Opera and Windows" src="https://img.shields.io/badge/runs%20on-Chrome%20%C2%B7%20Edge%20%C2%B7%20Opera%20%C2%B7%20Windows-B3BCC4?style=flat-square&labelColor=1D2227">
</p>

**English** · [Español](README.es.md)

</div>

**FlashNode** puts MicroPython, your own firmware or a GitHub project onto an ESP32 board, straight from the browser.
Plug the board in and FlashNode identifies the chip, checks that the image really belongs on it, then erases, writes,
verifies and resets it. You do not need Python, esptool or a toolchain. It runs at
**[flashnode.pages.dev](https://flashnode.pages.dev)** over Web Serial, and there is a Windows app as well.

<div align="center">
  <img src="docs/assets/demo.webp" alt="FlashNode Web writing MicroPython onto a simulated ESP32-S3: segmented progress with speed and time left, then the gold Done result and the log" width="100%">
  <br>
  <sub>A real run of the web app in demo mode: detection, SHA-256 check, write, verify, done.</sub>
</div>

<div align="center">
  <a href="https://youtu.be/oZS0Ac0IGLY"><img src="docs/assets/video.webp" alt="Watch the FlashNode video on YouTube: flash ESP32 boards in your browser, no installs" width="640"></a>
  <br>
  <sub>▶ <a href="https://youtu.be/oZS0Ac0IGLY">Watch the video on YouTube</a>: flash, code and test ESP32 boards from the browser. No installs.</sub>
</div>

## Start in a minute

| You want to… | Do this |
|---|---|
| **Put MicroPython on a board** | Open [flashnode.pages.dev](https://flashnode.pages.dev) in desktop Chrome, Edge or Opera, press **Connect board**, pick the port and press **Flash firmware**. |
| **Flash your own `.bin`** | Same page, choose **Custom firmware** and drop the file or an ESP-IDF / PlatformIO build folder. FlashNode suggests the offset and refuses an image for another chip. |
| **Run a project from GitHub** | Open the **Project** tab, paste the repository link and FlashNode picks the right release file or MicroPython project for your chip. |
| **Just look around** | Open [the demo](https://flashnode.pages.dev/?demo=esp32s3). It simulates an ESP32-S3 with a working MicroPython prompt. Nothing touches real hardware. |
| **Use it offline on Windows** | Install [`FlashNode_Setup_3.2.0.exe`](https://github.com/gttealainctorw/FlashNode/releases/latest). No administrator rights needed. |

## Contents

[Why FlashNode](#why-flashnode) · [Tour](#tour) · [Web or Windows](#web-or-windows) · [AI assistant](#ai-assistant-optional) ·
[Security](#security-and-privacy) · [Hardware](#supported-hardware) · [Install](#download-and-install) ·
[Troubleshooting](#troubleshooting) · [How it works](#how-it-works) · [Build](#build-from-source) ·
[Contributing](#contributing) · [Limitations](#known-limitations)

## Why FlashNode

<table>
  <tr>
    <td width="33%" valign="top">
      <b>Nothing unverified is written</b><br>
      MicroPython images are pinned by SHA-256. Your own images must name the detected chip in their header, fit in
      the flash and not overlap. Every file is hashed again right before the write.
    </td>
    <td width="33%" valign="top">
      <b>From a GitHub link to a running board</b><br>
      Paste a repository, a ZIP, a folder or plain code. FlashNode finds the release file or project for your chip,
      checks the pins and flashes or uploads it.
    </td>
    <td width="33%" valign="top">
      <b>Errors explained in plain words</b><br>
      About 40 common serial errors (brownout, boot loop, watchdog, missing module…) are diagnosed in your browser,
      without AI or network. An optional assistant goes further.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>A whole classroom at once</b><br>
      Several boards in parallel, a recipe you share by link or QR code, labels, notes and a flash history by MAC
      address.
    </td>
    <td valign="top">
      <b>More than a flasher</b><br>
      Serial monitor and REPL, a file manager, <code>mip</code> packages, Wi-Fi and Improv setup, a board self-test
      with a printable certificate, and fake-flash detection.
    </td>
    <td valign="top">
      <b>Private by design</b><br>
      Everything runs on your computer under a strict Content-Security-Policy: no third-party scripts, no cookies.
      Works offline once loaded, in English and Spanish.
    </td>
  </tr>
</table>

## Tour

<table>
  <tr>
    <td width="50%" valign="middle">
      <h3>Project: from a repository to the board</h3>
      <p>Paste a GitHub link, a ZIP or a folder. FlashNode recognises release binaries, ESP Web Tools manifests,
      build folders and MicroPython, CircuitPython, Arduino, PlatformIO and ESP-IDF projects. It picks the file for
      the connected chip, checks its SHA-256 and validates the image before it reaches the Flash tab.</p>
      <p><sub>Shown: the built-in offline example, verified and validated for an ESP32-S3.</sub></p>
    </td>
    <td width="50%"><img src="docs/assets/project.webp" alt="Project tab: a release with one .bin for an ESP32-S3, SHA-256 verified and validated as a full image" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/monitor.webp" alt="Monitor tab: an ImportError in the REPL and the local diagnosis 'A module cannot be found' with three things to try" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Monitor: a console that explains itself</h3>
      <p>The REPL opens right after flashing. When something fails, the local diagnosis names the problem and lists
      what to try, with no AI and no network. If you want more, one click asks the assistant; its answer shows the
      model and how sure it is.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <h3>Files, packages and Wi-Fi</h3>
      <p>Browse, edit, run, upload and download files on a MicroPython board over the raw REPL. Every write is read
      back and compared. Install packages with <code>mip</code> without Wi-Fi on the board, and set up Wi-Fi or
      Improv without writing code.</p>
    </td>
    <td width="50%"><img src="docs/assets/files.webp" alt="Files tab: MicroPython connection details, used space and the board's files and folders" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/test.webp" alt="Test tab: the board passed, 11 checks OK including firmware, processor, temperature, flash, RAM, PSRAM, Wi-Fi, Bluetooth and I2C" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Board self-test</h3>
      <p>Checks the chip, memory, Wi-Fi, Bluetooth, I2C and an LED (plain or NeoPixel) using the usual pins of your
      board, spots counterfeit flash and ends with a printable certificate with a QR code.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <h3>Classroom</h3>
      <p>Prepare a batch of boards for a workshop: several at the same time, live progress per board, retry the
      failed ones, share the recipe by link or QR code, print labels and keep the history by MAC address.</p>
    </td>
    <td width="50%"><img src="docs/assets/classroom.webp" alt="Classroom tab: four simulated boards, two writing at 82 percent and two waiting, with overall progress" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/settings.webp" alt="Settings: AI assistant switch and provider cards for Z.ai GLM-4.7-Flash, Try without a key, SiliconFlow and Alibaba Qwen" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Bring your own AI, or none</h3>
      <p>AI is optional and never on the critical path. Pick a provider, starting with Z.ai GLM-4.7-Flash because its
      key is free, or use <i>Try without a key</i>. Turn it off and nothing leaves your browser.</p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/flash-dark.webp" alt="Flash tab in the dark theme after a successful flash: 3D board, board facts with the flash size in dot-matrix digits, gold Done result and log" width="100%"></td>
    <td width="50%"><img src="docs/assets/flash-light.webp" alt="The same screen in the light theme" width="100%"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>Two themes built on a circuit board: a dark solder mask and a light datasheet. Orange is for actions, gold for
    what is correct and verified, coral for errors. Keyboard shortcuts: <kbd>D</kbd> detect, <kbd>F</kbd> flash, <kbd>Esc</kbd> stop.</sub></td>
  </tr>
</table>

<details>
<summary><b>On a phone</b></summary>
<br>
<p align="center"><img src="docs/assets/mobile.webp" alt="FlashNode Web on a phone: the home screen and a simulated board in the Flash tab" width="560"></p>
<p align="center"><sub>Flashing needs Web Serial, which only desktop Chrome, Edge and Opera provide. On a phone you can explore everything in demo mode.</sub></p>
</details>

## Web or Windows

Start with the web app: it does more and there is nothing to install. The Windows app covers the core flashing job
offline and shares the same look.

| | **FlashNode Web** | **FlashNode for Windows** |
|---|---|---|
| Install | Nothing: open the page (it can be installed as an app) | Installer, no administrator rights |
| Runs on | Desktop Chrome, Edge or Opera (Web Serial) | Windows 10 and 11, 64-bit |
| MicroPython, SHA-256 verified | Yes | Yes |
| Your own `.bin` or ESP-IDF / PlatformIO build folder | Yes | Yes |
| Safety gate: chip, offsets, overlaps, flash size | Yes | Yes |
| Back up the flash first | Yes, and restore it later | Yes |
| Several boards | Classroom view | Up to three in parallel, workshop mode |
| GitHub repository to board | Yes | |
| Monitor and REPL, files, `mip` packages, Wi-Fi | Yes | |
| Board self-test and certificate | Yes | |
| Optional AI assistant | Yes | |
| Records | Flash history by MAC | CSV job report, log export |
| Updates | Banner when a new version is published | Notice in the status bar with a link to the release |
| Offline | Once the page has loaded | Yes, after the first MicroPython download per chip |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/desktop-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/desktop-light.webp">
  <img alt="FlashNode for Windows flashing three boards: COM3 done, COM5 writing at 60 percent, COM7 failed with the reason in the console" src="docs/assets/desktop-dark.webp" width="100%">
</picture>

## AI assistant (optional)

The assistant analyses projects, adapts pins and explains serial errors. FlashNode works the same without it.

| Provider | Key | Notes |
|---|---|---|
| **Z.ai GLM-4.7-Flash** (recommended) | Free | GLM-4.7-Flash, GLM-4.5-Flash and GLM-4.6V-Flash (vision), through the FlashNode relay |
| **Try without a key** | None | Workers AI on FlashNode's own endpoint; a daily quota shared by everyone, 40 requests per IP per day |
| SiliconFlow | Free quota | Free small models such as Qwen3-8B and GLM-4-9B |
| Alibaba Model Studio (Qwen) | Free quota | 1M tokens per model for 90 days on a new account |
| OpenRouter (`:free` models) | Free quota | About 50 requests per day |
| Google Gemini, Groq, Cerebras, Mistral | Free tier | With per-minute or daily limits |
| DeepSeek, Anthropic Claude | Paid | Pay per use |
| Ollama, LM Studio | Local | Free and private, runs on your machine |

> [!NOTE]
> Keys stay in memory unless you tick *Remember on this device*; then they are encrypted with AES-GCM using a
> non-extractable key in IndexedDB. Secrets in logs and code (keys, tokens, passwords) are masked before anything is
> sent, and every AI answer is checked and shown to you before it is applied.

## Security and privacy

- **Nothing unverified is written.** Catalog images must match a pinned SHA-256 (ESP32, ESP32-C3) or the hash
  recorded on their first download (trust on first use for ESP32-S2 and S3, marked as such until pinned). Downloads
  are HTTPS-only and size-capped, written to a temporary file and moved into place only after verification; cached
  images are hashed again before every use.
- **Custom firmware** must be a valid ESP image whose header names the detected chip. Parts must be aligned, must not
  overlap and must fit in the board's flash. Build folders cannot reference files outside themselves.
- **The web app** runs entirely in your browser under a strict Content-Security-Policy, loads nothing from third
  parties and never accepts a firmware URL from the address bar. Three small Cloudflare Pages Functions only do what a
  static page cannot: fetch GitHub releases and MicroPython packages (CORS), relay Z.ai requests and serve the keyless
  AI tier.
- **Visits are counted anonymously, on the server.** Each page load adds one entry with the country, the referring
  site, the browser family, phone or computer, the browser language and an optional `?ref=` tag. No script runs in
  the page for this and no cookie is set. The IP address, full user agent and full referrer are never stored, so two
  visits cannot be linked. Entries are kept for three months (Cloudflare Workers Analytics Engine). Code:
  [`web/functions/_lib/visits.ts`](web/functions/_lib/visits.ts).
- **The desktop app** runs esptool in a child process with an argument list (no shell), checks serial port names
  against an allowlist, restricts its DLL search path and neutralises spreadsheet formulas in CSV reports. Its update
  check only reads `version.json` from this repository; it never downloads or runs anything by itself.

Found a vulnerability? Please report it privately by email (see [Feedback and contact](#feedback-and-contact)) rather
than in a public issue.

## Supported hardware

| Chip | MicroPython from the catalog | Status |
|---|---|---|
| ESP32 | v1.24.0 `ESP32_GENERIC` at 0x1000 | **Physically validated** in 1.0.0 (ESP32-D0WD-V3, CH340) |
| ESP32-S2 | v1.24.0 `ESP32_GENERIC_S2` at 0x1000 | Supported, not physically validated |
| ESP32-S3 | v1.24.0 `ESP32_GENERIC_S3` at 0x0 | Supported, not physically validated |
| ESP32-C3 | v1.24.0 `ESP32_GENERIC_C3` at 0x0 | Supported, not physically validated |

**Your own firmware** can target any chip esptool supports (ESP32-C2, C5, C6, C61, H2, P4 and more) as long as the
image header names the detected chip. Physical validation in 1.0.0 covered detection, full erase and write,
verification, reset into the REPL, repeated flashing, a busy port and recovery after an interrupted write. Later
features were tested with automated tests and simulated boards, so **reports from real hardware are very welcome**.

## Download and install

| Version | How to get it |
|---|---|
| **Web** | Open **<https://flashnode.pages.dev>** in desktop Chrome, Edge or Opera. Nothing to install. |
| **Windows** | [`FlashNode_Setup_3.2.0.exe`](https://github.com/gttealainctorw/FlashNode/releases/latest) from the latest release, with `SHA256SUMS.txt` to verify it. |

Check the installer in PowerShell before running it, and compare the result with `SHA256SUMS.txt`:

```powershell
Get-FileHash .\FlashNode_Setup_3.2.0.exe -Algorithm SHA256
```

<details>
<summary><b>Installing and updating the Windows app</b></summary>

1. Download `FlashNode_Setup_3.2.0.exe` from the [latest release](https://github.com/gttealainctorw/FlashNode/releases/latest).
2. Run it. By default it installs for the current user only, so **no administrator rights are needed**; administrators
   can choose *Install for all users*.
3. Follow the wizard (optionally tick *Create a desktop shortcut*) and launch **FlashNode** from the Start menu.

Requirements: Windows 10 or 11, 64-bit, and the USB driver of your board (CH340, CP210x, FTDI…; boards with native USB
need none). Internet access is needed the first time a chip family is flashed with MicroPython; later flashes work
offline, and custom firmware never needs the network. You do **not** need Python or esptool.

The installer is not code-signed, so SmartScreen may show *"Windows protected your PC"* on first run: choose *More
info → Run anyway*.

**Updating.** From 3.2.0 on, the app checks this repository at start-up. When a newer version exists the status bar
shows *Update available*; click it to open the release page, then run the new installer over the old one. It replaces
the installation in place and keeps your settings. Versions up to 3.0.0 never check, so install 3.2.0 by hand once.
Uninstall from *Settings → Apps*.

</details>

<details>
<summary><b>Using the Windows app</b></summary>

1. Connect the board or boards over USB and open FlashNode. Within two seconds each port appears and is identified;
   **Ready** means the chip can be flashed with the selected firmware. The TX/RX lights in the top bar show the link.
2. In the **Firmware** panel choose *MicroPython (official)* or *Custom firmware* (*Choose .bin…* or *Choose build
   folder…*). For a single `.bin`, check the suggested offset. Boards whose chip does not match show *Incompatible
   firmware*.
3. Pick the options: write speed, *Erase flash first*, *Back up current flash first*, *Workshop mode*.
4. Tick the boards (or *Select all*) and press **Flash N devices**; **Stop** cancels.
5. Watch each row: *Connecting → (Backing up) → Erasing → Writing → Done*. The console keeps esptool's own output.

What to expect: detection takes about a second per board (*Port busy* means another program has the port open).
Writing the 1.7 MB ESP32 image takes about two minutes at 115200 baud and is several times faster at 460800 or 921600,
with an automatic fallback to 115200. A board interrupted mid-write is recoverable: flash it again.

</details>

## Troubleshooting

<details>
<summary><b>My board does not appear</b></summary>

1. Use a USB cable that carries data. Many cables only charge.
2. Plug the board straight into the computer, not into a hub, and try another port.
3. Install the driver of your USB chip (CP210x or CH340 / CH9102) if no port shows up.
4. Close the Arduino IDE, other serial monitors and other browser tabs that may be using the port.
5. If it still fails, put the board in BOOT mode (below) and connect again.

</details>

<details>
<summary><b>What is BOOT mode and when do I need it?</b></summary>

BOOT (download) mode makes the chip wait for new firmware instead of running the old one. FlashNode resets most boards
into it by itself; do it by hand only if detection keeps failing:

1. Hold **BOOT** (it may be labelled IO0 or GPIO0).
2. While holding it, press and release **EN** (or RESET).
3. Release BOOT and connect again. After flashing, press EN to start the new program.

Boards with native USB (S2, S3, C3, C6) often enter this mode by themselves. Boards without a BOOT button can be
connected while GPIO0 is held to GND.

</details>

<details>
<summary><b>The flash stopped halfway</b></summary>

Nothing is lost for good: the bootloader lives in ROM, so the board can always be flashed again. Lower the speed to
115200, use a shorter cable or another port and press **Flash** again. If the error repeats, the Monitor tab's
diagnosis and the log usually name the cause (power, cable, wrong chip).

</details>

## How it works

```mermaid
flowchart LR
    A["Plug in<br/>the board"] --> B["Identify the chip<br/>MAC, flash, PSRAM, USB"]
    B --> C{"Firmware"}
    C -->|MicroPython| D["Pinned SHA-256"]
    C -->|.bin or build folder| E["Header names the chip<br/>alignment, overlaps, size"]
    C -->|GitHub repo| F["File for this chip<br/>SHA-256 checked"]
    D & E & F --> G["Optional backup"]
    G --> H["Erase, write, verify<br/>reset into the firmware"]
```

```mermaid
flowchart LR
    BOARD(["ESP32 board"]) <-->|USB, Web Serial| APP["FlashNode Web<br/>in your browser"]
    subgraph PAGES["Cloudflare Pages, same origin"]
        FW["MicroPython images<br/>and catalog"]
        PX["/api/proxy<br/>GitHub, micropython-lib"]
        FREE["/api/ai/free<br/>Workers AI, no key"]
        RELAY["/api/ai/relay<br/>Z.ai"]
    end
    APP --> FW & PX & FREE & RELAY
    APP -.->|your key| EXT["Other AI providers<br/>local Ollama, LM Studio"]
```

<p>
  <img alt="Svelte 5" src="https://img.shields.io/badge/Svelte_5-FF3E00?style=flat-square&logo=svelte&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="three.js" src="https://img.shields.io/badge/three.js-1D2227?style=flat-square&logo=threedotjs&logoColor=white">
  <img alt="esptool-js" src="https://img.shields.io/badge/esptool--js-E7352C?style=flat-square&logo=espressif&logoColor=white">
  <img alt="Web Serial" src="https://img.shields.io/badge/Web_Serial-1D2227?style=flat-square&logo=googlechrome&logoColor=white">
  <img alt="Cloudflare Pages" src="https://img.shields.io/badge/Cloudflare_Pages-F38020?style=flat-square&logo=cloudflarepages&logoColor=white">
  <img alt="Python 3.13" src="https://img.shields.io/badge/Python_3.13-3776AB?style=flat-square&logo=python&logoColor=white">
  <img alt="PySide6" src="https://img.shields.io/badge/PySide6-41CD52?style=flat-square&logo=qt&logoColor=white">
</p>

The web app drives esptool-js over Web Serial; the 3D board is drawn with three.js and falls back to an illustration
without WebGL or when the system asks for reduced motion. The desktop app never calls a system-wide Python or esptool:
every operation runs in a child process executing `app/esptool_helper.py` (from source) or `FlashNode.exe --esptool …`
(packaged), which reports progress, chip details and classified errors back to the UI. `FlashNode.exe --esptool
self-test` checks an installed copy.

<details>
<summary><b>Repository layout</b></summary>

```
web/                    FlashNode Web (Svelte 5, TypeScript, esptool-js, three.js), see web/README.md
├── src/                UI and design system, sessions, firmware, repo analysis, MicroPython tools, AI
└── functions/          Cloudflare Pages Functions (/api/proxy, /api/ai/free, /api/ai/relay)
app/                    desktop app (Python 3.13, PySide6)
├── main.py             entry point; also dispatches the --esptool helper mode
├── controller.py       UI ↔ backend: scanning, identification, jobs, cancel, workshop mode, reports
├── workers.py          QThread workers wrapping the blocking backend calls
├── flasher.py          detect_ports() and flash(): detect → firmware → backup → erase → write
├── esptool_helper.py   child process that runs esptool and reports @@PROGRESS / @@CHIP / @@ERROR
├── chips.py            chip names, offsets and MicroPython builds
├── firmware.py         MicroPython catalog, verified downloads and cache
├── firmware_image.py   ESP image parsing and the custom-firmware safety gate
├── firmware_source.py  .bin files and ESP-IDF / PlatformIO build folders (flasher_args.json)
├── updater.py          update notice from version.json
├── report.py           CSV job report and log export
├── security.py         process hardening (DLL search path)
└── ui/                 design tokens, fonts, components and views
tests/                  desktop test suite, esptool output fixtures, synthetic image builders
tools/build_release.py  release pipeline (PyInstaller + Inno Setup + checksums)
```

</details>

## Build from source

**Web** (Node 22 or newer):

```powershell
cd web
npm ci
npm run dev      # development server
npm test         # about 1,500 unit tests
npm run build    # downloads and verifies the MicroPython images, then builds dist/
```

Hosting, step by step and in Spanish: [`web/DEPLOY.md`](web/DEPLOY.md). Features and architecture:
[`web/README.md`](web/README.md).

**Desktop** (Python 3.13 on Windows; tested with PySide6 6.11, esptool 5.2.0, pyserial 3.5, PyInstaller 6.19 and Inno
Setup 6):

```powershell
git clone https://github.com/gttealainctorw/FlashNode.git
cd FlashNode
py -3.13 -m pip install -r requirements.txt
py -3.13 -m app.main
```

```powershell
py -3.13 -m unittest discover -s tests -t .    # 349 tests, no hardware needed
py -3.13 -m pip install -r requirements-build.txt
py -3.13 tools\build_release.py                 # dist\FlashNode\ and release\FlashNode_Setup_<version>.exe
```

The version comes from `version.json` only. Neither test suite needs hardware: they replay real esptool output and use
synthetic images, fake servers and simulated boards. When releasing the desktop app, publish the GitHub release first
and push the new `version.json` afterwards, so the update notice never points at a release without an installer.

<details>
<summary><b>What's new in 3.2, 3.1, 3.0 and 2.0</b></summary>

**3.2**
- New look on the web and on Windows, built on the circuit board itself: a dark solder-mask theme and a light
  datasheet theme, Instrument Sans and Geist Mono, keycap buttons, silkscreen panels and notices, a segmented progress
  meter, TX/RX link lights, a gold verified seal and dot-matrix readouts.
- Web: the 3D board rises in, swaps shape when the chip changes and shows a short exploded view the first time each
  board shape is detected (nothing moves when reduced motion is on).
- Windows: the bundled fonts now actually load, and the app tells you when a new version is out.

**3.1**
- Project tab: the code box becomes an editor in the style of VS Code, with explorer, tabs, syntax highlighting,
  autocompletion, Python problems, status bar and the usual shortcuts. The Files tab uses the same editor.
- An update banner and a what's-new card when a new version of the web app is published.

**3.0**
- FlashNode Web rebuilt in Svelte 5 and TypeScript, with a 3D board stage.
- Project tab: from a GitHub link, ZIP, folder or code to a working board.
- MicroPython files over the raw REPL, `mip` packages, Wi-Fi and Improv, board self-test with certificate, fake-flash
  detection.
- Classroom: recipes, several boards at once, share links and QR, labels, history by MAC, backup restore.
- Optional AI with your own key, Z.ai GLM-4.7-Flash suggested first, plus a keyless tier.

**2.0**
- Custom firmware: a single `.bin` with a suggested offset, or an ESP-IDF / PlatformIO build folder.
- Safety gate against images for another chip, overlapping parts, parts beyond the flash and files changed after
  picking them.
- Verified downloads, the first FlashNode Web, new desktop UI with themes, backup, *Stop*, workshop mode and CSV
  reports.

Full list: [RELEASE_NOTES.md](RELEASE_NOTES.md).

</details>

## Contributing

Contributions of every kind are welcome: bug reports and ideas, **tests on real hardware** (especially ESP32-S2, S3, C3
and the newer features), pinning the SHA-256 of the S2 and S3 images, more chips and firmware, documentation, UI and
accessibility, and automated tests.

Fork → branch → change → run the tests (`npm test` in `web/`, `py -3.13 -m unittest discover -s tests -t .`) → pull
request. Please keep pull requests focused and say what you tested, and on which hardware. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## Feedback and contact

Suggestions, bug reports, results from other boards and collaboration proposals are all welcome.

- GitHub Issues: <https://github.com/gttealainctorw/FlashNode/issues>
- Email: **carlosaalain@gmail.com**

## Known limitations

- Only the ESP32 (D0WD-V3) was physically validated, in 1.0.0. ESP32-S2, S3, C3 and the features since 2.0 were tested
  with automated tests and simulated boards only.
- Flashing needs desktop Chrome, Edge or Opera (Web Serial). Firefox, Safari and mobile browsers can open the demo but
  cannot flash.
- The keyless AI tier shares one daily Workers AI allowance and allows 40 requests per IP per day; for regular use, add
  your own free key.
- The desktop app is Windows only. Its executable and installer are not signed (SmartScreen warns on first run), and
  it tells you about updates but does not install them by itself. Set `FLASHNODE_UPDATE_URL` to an empty value to turn
  the check off.

## License

MIT, see [LICENSE.txt](LICENSE.txt). MicroPython images come from micropython.org under their own MIT License. esptool
is GPL-2.0-or-later and is bundled unmodified; esptool-js is Apache-2.0. Instrument Sans and Geist Mono are under the
SIL Open Font License 1.1.

<div align="center">
  <br>
  <a href="https://flashnode.pages.dev"><b>flashnode.pages.dev</b></a>
  <br>
  <sub>If FlashNode saved you some time, a star helps other makers find it.</sub>
</div>
