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
  <a href="https://github.com/gttealainctorw/FlashNode/releases/latest">Download for Windows</a>
  &nbsp;·&nbsp;
  <a href="web/README.md">Docs</a>
  &nbsp;·&nbsp;
  <a href="RELEASE_NOTES.md">Release notes</a>
</p>

<p>
  <a href="https://flashnode.pages.dev"><img alt="Web app" src="https://img.shields.io/website?url=https%3A%2F%2Fflashnode.pages.dev&label=web%20app&up_message=online&up_color=3DDC97&down_color=FF5A4F&style=flat-square&labelColor=171C22"></a>
  <a href="https://github.com/gttealainctorw/FlashNode/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/gttealainctorw/FlashNode?label=release&color=FFB020&style=flat-square&labelColor=171C22"></a>
  <a href="https://github.com/gttealainctorw/FlashNode/releases"><img alt="Downloads" src="https://img.shields.io/github/downloads/gttealainctorw/FlashNode/total?label=downloads&color=FFB020&style=flat-square&labelColor=171C22"></a>
  <a href="LICENSE.txt"><img alt="MIT license" src="https://img.shields.io/github/license/gttealainctorw/FlashNode?color=5AB0FF&style=flat-square&labelColor=171C22"></a>
  <img alt="Runs on Chrome, Edge, Opera and Windows" src="https://img.shields.io/badge/runs%20on-Chrome%20%C2%B7%20Edge%20%C2%B7%20Opera%20%C2%B7%20Windows-9AA4AE?style=flat-square&labelColor=171C22">
</p>

**English** · [Español](README.es.md)

</div>

**FlashNode** is an open-source ESP32 flasher that lives in your browser. Plug in a board, choose MicroPython, your own
firmware or a GitHub repository, and FlashNode identifies the chip, checks that the image really belongs on it, then
erases, writes, verifies and resets the board. No Python, no esptool, no drivers to hunt down: it runs on
**[flashnode.pages.dev](https://flashnode.pages.dev)** with Web Serial and esptool-js, and there is a Windows app too.

<div align="center">
  <img src="docs/assets/demo.gif" alt="FlashNode Web writing MicroPython onto an ESP32-S3: progress, speed and verification, then the board is ready" width="100%">
  <br>
  <sub>Real recording of the web app in demo mode, sped up 2x. The 3D board shows the detected chip, memory and USB.</sub>
</div>

> [!TIP]
> **No board at hand?** Open [flashnode.pages.dev/?demo=esp32s3](https://flashnode.pages.dev/?demo=esp32s3). Demo mode
> simulates an ESP32-S3 with a working MicroPython console, so you can try detection, flashing, files, tests and the
> classroom view without risk. Nothing is written to real hardware.

## Contents

[Highlights](#highlights) · [Tour](#tour) · [Web or Windows](#web-or-windows) · [AI assistant](#ai-assistant-optional) ·
[Security](#security-and-privacy) · [Hardware](#supported-hardware) · [Download](#download-and-install) ·
[How it works](#how-it-works) · [Build](#build-from-source) · [Contributing](#contributing) · [Limitations](#known-limitations)

## Highlights

<table>
  <tr>
    <td width="33%" valign="top">
      <b>Nothing unverified is written</b><br>
      MicroPython images are pinned by SHA-256. Your own images must name the detected chip in their header, fit the
      flash and not overlap. Every file is hashed again right before the write.
    </td>
    <td width="33%" valign="top">
      <b>From a GitHub link to a running board</b><br>
      Paste a repository, ZIP, folder or code. FlashNode finds the right release asset or project for your chip,
      checks the pins and flashes or uploads it.
    </td>
    <td width="33%" valign="top">
      <b>Errors explained in plain words</b><br>
      Around 40 known serial errors (brownout, boot loop, watchdog, missing module…) are diagnosed in your browser
      without AI. An optional assistant goes further.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <b>A whole classroom at once</b><br>
      Several boards in parallel, a shareable recipe with a link and QR code, labels, notes and a flash history by
      MAC address.
    </td>
    <td valign="top">
      <b>More than a flasher</b><br>
      Serial monitor and REPL, a file manager, <code>mip</code> packages, Wi-Fi and Improv setup, a board self-test with
      a printable certificate and fake-flash detection.
    </td>
    <td valign="top">
      <b>Private by design</b><br>
      Everything runs on your computer. Strict Content-Security-Policy, no third-party scripts, no cookies; visits are
      only counted anonymously on the server. Works offline once loaded, in English and Spanish.
    </td>
  </tr>
</table>

## Tour

<table>
  <tr>
    <td width="50%" valign="middle">
      <h3>Project: from a repository to the board</h3>
      <p>Paste a GitHub link, a ZIP or a folder. FlashNode recognises release binaries, ESP Web Tools manifests, build
      folders and MicroPython, CircuitPython, Arduino, PlatformIO and ESP-IDF projects, picks the file for the
      connected chip and verifies it before it reaches the Flash tab.</p>
      <p><sub>Shown: the Tasmota release for an ESP32-S3, SHA-256 verified.</sub></p>
    </td>
    <td width="50%"><img src="docs/assets/project.webp" alt="Project tab: tasmota32s3.factory.bin selected for an ESP32-S3, SHA-256 verified, validation passed" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/ai.webp" alt="Monitor tab: local diagnosis of a missing module and an AI explanation with causes and steps" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Monitor: a console that explains itself</h3>
      <p>The REPL opens right after flashing. When something fails, the local diagnosis names the problem and what to
      try, with no AI and no network. If you want more, one click asks the assistant, and its answer shows the model
      and how confident it is.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <h3>Files, packages and Wi-Fi</h3>
      <p>Browse, edit, run, upload and download files on a MicroPython board over the raw REPL. Install packages with
      <code>mip</code>, and set up Wi-Fi or Improv without writing a line of code.</p>
    </td>
    <td width="50%"><img src="docs/assets/files.webp" alt="Files tab: MicroPython connection details and the board's file system" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/test.webp" alt="Test tab: I2C pins, LED pin and type, Wi-Fi and Bluetooth scans" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Board self-test</h3>
      <p>Checks the chip, memory, Wi-Fi, Bluetooth, I2C and an LED (plain or NeoPixel) with the usual pins for your
      board, spots counterfeit flash, and ends with a printable certificate with a QR code.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <h3>Classroom</h3>
      <p>Prepare a batch of boards for a workshop: several at the same time, live progress per board, retry the failed
      ones, share the recipe by link or QR code, print labels and keep the history by MAC address.</p>
    </td>
    <td width="50%"><img src="docs/assets/classroom.webp" alt="Classroom tab: four boards, one done, two flashing, overall progress and average time" width="100%"></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/settings.webp" alt="Settings: AI provider cards for Z.ai GLM-4.7-Flash, Try without a key, SiliconFlow and Alibaba Qwen" width="100%"></td>
    <td width="50%" valign="middle">
      <h3>Bring your own AI, or none</h3>
      <p>AI is optional and off the critical path. Pick a provider, starting with Z.ai GLM-4.7-Flash because its key
      is free, or <i>Try without a key</i>. Turn it off and nothing leaves your browser.</p>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td width="50%"><img src="docs/assets/landing-dark.webp" alt="Home screen in the graphite dark theme" width="100%"></td>
    <td width="50%"><img src="docs/assets/landing-light.webp" alt="Home screen in the light datasheet theme" width="100%"></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><sub>Two themes: <b>graphite</b> and <b>datasheet</b>. Keyboard shortcuts (<kbd>D</kbd> detect, <kbd>F</kbd> flash, <kbd>Esc</kbd> stop) and a layout that adapts down to phone size.</sub></td>
  </tr>
</table>

<details>
<summary><b>Small screens</b></summary>
<br>
<p align="center"><img src="docs/assets/mobile.webp" alt="FlashNode Web on a phone: home screen and a simulated board" width="560"></p>
<p align="center"><sub>Flashing needs Web Serial, which desktop Chrome, Edge and Opera provide. On a phone you can explore the app in demo mode.</sub></p>
</details>

## Web or Windows

FlashNode started as a Windows app. Since 3.0 the web version does more, and it is the one to start with.

| | **FlashNode Web** | **FlashNode for Windows** |
|---|---|---|
| Install | Nothing: open the page (installable as an app) | Installer, no administrator rights |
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
| Offline | Once the page has loaded | Yes, after the first MicroPython download |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/desktop-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/desktop-light.webp">
  <img alt="FlashNode for Windows flashing three boards: one in progress, one done, one failed with the reason" src="docs/assets/desktop-dark.webp" width="100%">
</picture>

## AI assistant (optional)

The assistant analyses projects, adapts pins and explains serial errors. FlashNode works the same without it.

| Provider | Key | Notes |
|---|---|---|
| **Z.ai GLM-4.7-Flash** (recommended) | Free | GLM-4.7-Flash, GLM-4.5-Flash and GLM-4.6V-Flash (vision), through the FlashNode relay |
| **Try without a key** | None | Workers AI on FlashNode's own endpoint; daily quota shared by everyone, 40 requests per IP per day |
| SiliconFlow | Free quota | Free small models such as Qwen3-8B and GLM-4-9B |
| Alibaba Model Studio (Qwen) | Free quota | 1M tokens per model for 90 days on a new account |
| OpenRouter (`:free` models) | Free quota | About 50 requests per day |
| Google Gemini, Groq, Cerebras, Mistral | Free tier | With per-minute or daily limits |
| DeepSeek, Anthropic Claude | Paid | Pay per use |
| Ollama, LM Studio | Local | Free and private, runs on your machine |

> [!NOTE]
> Keys stay in memory unless you tick *Remember on this device*; then they are encrypted with AES-GCM using a
> non-extractable key in IndexedDB. Secrets in logs and code (keys, tokens, passwords) are masked before anything is
> sent, and every AI answer is validated and shown to you before it is applied.

## Security and privacy

- **Nothing unverified is written.** Catalog images must match a pinned SHA-256 (ESP32, ESP32-C3) or the hash
  recorded on their first download (trust on first use for ESP32-S2/S3, flagged in amber until pinned). Downloads are
  HTTPS-only, size-capped, written to a temporary file and moved into place only after verification; cached images
  are hashed again before every use.
- **Custom firmware** must be a valid ESP image whose header names the detected chip. Parts must be aligned, must not
  overlap and must fit in the board's flash. Build folders cannot reference files outside themselves.
- **The web app** runs entirely in your browser under a strict Content-Security-Policy, loads nothing from third
  parties and never accepts a firmware URL from the address bar. Three small Cloudflare Pages Functions only do what a
  static page cannot: fetch GitHub releases and MicroPython packages (CORS), relay Z.ai requests and serve the keyless
  AI tier.
- **Visits are counted anonymously, on the server.** Each page load adds one entry with the country, the referring
  site, the browser family, phone or computer, the browser language and an optional `?ref=` tag. No script runs in
  the page for this, no cookie is set, and the IP address, full user agent and full referrer are never stored, so two
  visits cannot be linked. Entries are kept three months (Cloudflare Workers Analytics Engine). Code:
  [`web/functions/_lib/visits.ts`](web/functions/_lib/visits.ts).
- **The desktop app** runs esptool in a child process with an argument list (no shell), checks serial port names
  against an allowlist, restricts its DLL search path and neutralises spreadsheet formulas in CSV reports.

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
image header names the detected chip. Physical validation for 1.0.0 covered detection, full erase and write,
verification, reset into the REPL, repeated flashing, a busy port and recovery after an interrupted write. Later
features were tested with automated tests and simulated boards, so **reports from real hardware are very welcome**.

## Download and install

| Version | How to get it |
|---|---|
| **Web** | Open **<https://flashnode.pages.dev>** in desktop Chrome, Edge or Opera. Nothing to install. |
| **Windows** | [`FlashNode_Setup_3.2.0.exe`](https://github.com/gttealainctorw/FlashNode/releases/latest) from the latest release, with `SHA256SUMS.txt` to verify it. |

Check the installer in PowerShell before running it:

```powershell
Get-FileHash .\FlashNode_Setup_3.2.0.exe -Algorithm SHA256
```

<details>
<summary><b>Installing the Windows app</b></summary>

1. Download `FlashNode_Setup_3.2.0.exe` from the [latest release](https://github.com/gttealainctorw/FlashNode/releases/latest).
2. Run it. By default it installs for the current user only, so **no administrator rights are needed**; administrators
   can choose *Install for all users*.
3. Follow the wizard (optionally tick *Create a desktop shortcut*) and launch **FlashNode** from the Start menu.

Requirements: Windows 10 or 11, 64-bit, and the USB driver of your board (CH340, CP210x, FTDI…; boards with native USB
need none). Internet access is needed the first time a chip family is flashed with MicroPython; later flashes work
offline, and custom firmware never needs the network. You do **not** need Python or esptool.

The installer is not code-signed, so SmartScreen may show *"Windows protected your PC"* on first run: choose *More
info → Run anyway*. Upgrade by running a newer installer over the old one; uninstall from *Settings → Apps*.

</details>

<details>
<summary><b>Using the Windows app</b></summary>

1. Connect the board or boards over USB and open FlashNode. Within two seconds each port appears and is identified;
   **Ready** means the chip can be flashed with the selected firmware.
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

## How it works

```mermaid
flowchart LR
    A["Plug in<br/>the board"] --> B["Identify the chip<br/>MAC, flash, PSRAM, USB"]
    B --> C{"Firmware"}
    C -->|MicroPython| D["Pinned SHA-256"]
    C -->|.bin or build folder| E["Header names the chip<br/>alignment, overlaps, size"]
    C -->|GitHub repo| F["Asset for this chip<br/>SHA-256 checked"]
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
  <img alt="esptool-js" src="https://img.shields.io/badge/esptool--js-E7352C?style=flat-square&logo=espressif&logoColor=white">
  <img alt="Web Serial" src="https://img.shields.io/badge/Web_Serial-171C22?style=flat-square&logo=googlechrome&logoColor=white">
  <img alt="Cloudflare Pages" src="https://img.shields.io/badge/Cloudflare_Pages-F38020?style=flat-square&logo=cloudflarepages&logoColor=white">
  <img alt="Python 3.13" src="https://img.shields.io/badge/Python_3.13-3776AB?style=flat-square&logo=python&logoColor=white">
  <img alt="PySide6" src="https://img.shields.io/badge/PySide6-41CD52?style=flat-square&logo=qt&logoColor=white">
</p>

The desktop app never calls a system-wide Python or esptool. Every operation runs in a child process executing
`app/esptool_helper.py` (from source) or `FlashNode.exe --esptool …` (packaged), which reports progress, chip details
and classified errors back to the UI. `FlashNode.exe --esptool self-test` checks an installed copy.

<details>
<summary><b>Repository layout</b></summary>

```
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
├── report.py           CSV job report and log export
├── security.py         process hardening (DLL search path)
└── ui/                 theme tokens, icons, components and views
web/                    FlashNode Web (Svelte 5, TypeScript, esptool-js), see web/README.md
├── src/                UI, sessions, firmware, repo analysis, MicroPython tools, AI
└── functions/          Cloudflare Pages Functions (/api/proxy, /api/ai/free, /api/ai/relay)
tests/                  desktop test suite, esptool output fixtures, synthetic image builders
tools/build_release.py  release pipeline (PyInstaller + Inno Setup + checksums)
```

</details>

## Build from source

**Web** (Node 22):

```powershell
cd web
npm ci
npm run dev      # development server
npm test         # 1,309 unit tests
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
py -3.13 -m unittest discover -s tests -t .    # 342 tests, no hardware needed
py -3.13 -m pip install -r requirements-build.txt
py -3.13 tools\build_release.py                 # dist\FlashNode\ and release\FlashNode_Setup_<version>.exe
```

The version comes from `version.json` only. Neither test suite needs hardware: they replay real esptool output,
synthetic images, fake servers and simulated boards.

<details>
<summary><b>What's new in 3.1, 3.0 and 2.0</b></summary>

**3.1**
- Project tab: the code box becomes an editor in the style of VS Code, with explorer, tabs, syntax highlighting,
  autocompletion, Python problems, status bar and the usual shortcuts. A loaded project can be opened in it and
  analysed again; the Files tab uses the same editor.

**3.0**
- FlashNode Web rebuilt in Svelte 5 and TypeScript, with a 3D board stage and the graphite and datasheet themes.
- Project tab: from a GitHub link, ZIP, folder or code to a working board.
- MicroPython files over the raw REPL, `mip` packages, Wi-Fi and Improv, board self-test with certificate, fake-flash
  detection.
- Classroom: recipes, several boards at once, share links and QR, labels, history by MAC, backup restore.
- Optional AI with your own key, Z.ai GLM-4.7-Flash suggested first, plus a keyless tier.
- Desktop refresh: isometric board illustration, IBM Plex type, new icons and theme.

**2.0**
- Custom firmware: a single `.bin` with a suggested offset, or an ESP-IDF / PlatformIO build folder.
- Safety gate against images for another chip, overlapping parts, parts beyond the flash and files changed after
  picking them.
- Verified downloads, first FlashNode Web, new desktop UI with themes, backup, *Stop*, workshop mode and CSV reports.
- Fix: ESP32-S2 MicroPython is written at 0x1000.

Full list: [RELEASE_NOTES.md](RELEASE_NOTES.md).

</details>

## Contributing

Contributions of every kind are welcome: bug reports and ideas, **tests on real hardware** (especially ESP32-S2, S3, C3
and the newer features), pinning the SHA-256 of the S2/S3 images, more chips and firmware, documentation, UI and
accessibility, and automated tests.

Fork → branch → change → run the tests (`npm test` in `web/`, `py -3.13 -m unittest discover -s tests -t .`) → pull
request. Please keep pull requests focused and say what you tested, and on which hardware. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## Feedback and contact

Suggestions, bug reports, results from other boards and collaboration proposals are all welcome.

- GitHub Issues: <https://github.com/gttealainctorw/FlashNode/issues>
- Email: **carlosaalain@gmail.com**

## Known limitations

- Only the ESP32 (D0WD-V3) was physically validated, in 1.0.0. ESP32-S2, S3, C3 and the 2.0 and 3.0 features were
  tested with automated tests and simulated boards only.
- The keyless AI tier shares one daily Workers AI allowance and allows 40 requests per IP per day; for regular use, add
  your own free key.
- The executable and installer are not signed (SmartScreen warning on first run).
- The desktop app only tells you about updates (from 3.2.0 on): it reads `version.json` on GitHub at start-up and
  links to the release page; it never downloads or installs anything by itself. Set `FLASHNODE_UPDATE_URL` to an empty
  value to turn the check off. Versions up to 3.0.0 never check, so get 3.2.0 by hand once.
- The desktop app is Windows only. FlashNode Web needs desktop Chrome, Edge or Opera (Web Serial); Firefox, Safari and
  mobile browsers cannot flash.

## License

MIT, see [LICENSE.txt](LICENSE.txt). MicroPython images come from micropython.org under their own MIT License. esptool
is GPL-2.0-or-later and is bundled unmodified; esptool-js is Apache-2.0.

<div align="center">
  <br>
  <a href="https://flashnode.pages.dev"><b>flashnode.pages.dev</b></a>
  <br>
  <sub>If FlashNode saved you some time, a star helps other makers find it.</sub>
</div>
