# FlashNode 3.2.0 (desktop)

The Windows app catches up with the 3.2.0 look of FlashNode Web and starts
telling you about new versions. It goes from 3.0.0 to 3.2.0 so both share a
number.

* **Same design system as the web**: palette "máscara" in both themes (orange
  to act, gold for correct and verified, coral for errors, no traffic-light
  green), Instrument Sans and Geist Mono at regular weight, keycap buttons,
  silkscreen badges and notices, segmented progress meter, pin-1 mark on device
  rows instead of a coloured stripe.
* **Connection**: a USB plug with TX/RX lights in the top bar. RX glows while
  boards are linked; TX and RX alternate while flashing; coral on error. They
  stay lit instead of blinking when Windows animation effects are off.
* **Verified**: a gold seal next to *SHA-256 pinned*.
* **Readouts**: the detected chip and the overall percentage in the dot-matrix
  face of the logo.
* **Board illustration**: matte black solder mask with gold pads and LEDs in
  the new signal colours.
* **Fonts actually load**: the fonts are now bundled as TrueType. Qt's Windows
  font engine ignores WOFF, so the IBM Plex files of 3.0.0 never loaded in the
  installed app and it fell back to Segoe UI.
* **Update notice**: at start-up the app reads `version.json` on GitHub; when a
  newer version exists the status bar shows *Update available*, which opens the
  release page. Nothing is downloaded or installed automatically, and
  `FLASHNODE_UPDATE_URL` set to an empty value turns the check off. 3.0.0 never
  checked, so this version has to be installed by hand once.

Tests: 349 desktop.

# FlashNode 3.2.0 (web)

A new look built on the printed circuit board itself.

* **Palette "máscara"**: a carbon-grey dark theme that is easier to read and a
  warm light one. Three signal colours, one job each: orange to act, gold (the
  colour of ENIG pads) for correct and verified, coral for errors. No more
  traffic-light green. Every WCAG contrast check passes in both themes.
* **Type**: Instrument Sans and Geist Mono, self-hosted (SIL OFL). Regular
  weight everywhere; bold only on the primary action.
* **Components**: keycap buttons with the shortcut printed in the corner, panels
  with a silkscreen designator, silkscreen-outlined notices and results, square
  switches and a segmented progress meter.
* **Connection**: a USB plug with TX/RX lights instead of a green dot. RX glows
  while linked; both blink while data moves.
* **Verified**: a gold seal with the SHA-256 fingerprint that was checked.
* **Readouts**: flash size and progress in the dot-matrix face of the logo.
* **3D board**: matte black mask with gold pads and pins, colours from the
  theme, a rise-in entrance, a swap animation when the chip changes the board
  shape, and a short exploded view the first time each board shape is detected.
  Nothing moves when the system asks for reduced motion.
* **What's new card** for 3.2; the *Probar el editor* button stays with the 3.1
  notes.

# FlashNode 3.1.1

Web only. People with FlashNode open, in a tab or installed as an app, now hear
about updates.

* **New version banner**: when a new build is published while FlashNode is
  open, a banner offers *Recargar* / *Más tarde*. Reloading is refused while a
  board is busy (flashing, uploading, testing), and the editor draft is saved
  before the page goes away. The app checks for a new build right after
  opening, every hour, and when the tab comes back to the foreground.
* **No false alarms**: each build writes its id into the page
  (`<meta name="flashnode-build">`) and its service worker reports the same id.
  The build that belongs to the page just opened is activated quietly, which
  also keeps its files cached for offline use; only a different build is
  announced.
* **What's new card**: shown once to returning users after an update (people
  coming from 3.0 are recognised by their service worker or saved preferences),
  with a *Probar el editor* button. First visits see nothing.

Tests: 1458 web (34 new), checked in the browser with a simulated deploy; test
log in `docs/PRUEBAS_FlashNode_3.1.md`, section 6.

# FlashNode 3.1.0

The code box in *Proyecto* becomes a code editor in the style of VS Code. Web
only: the desktop app is unchanged and stays at 3.0.0.

## Highlights

* **Editor** (was *Pegar*): explorer with folders, new file (`lib/sensor.py`
  creates the folder), rename with `F2`, delete with `Supr` and confirmation,
  open files from the computer or drop them in; tabs; problems panel; status
  bar (line and column, selection, cursors, language, indentation, encoding,
  size, files, draft state); MicroPython and Arduino templates that use no pins;
  maximise.
* **CodeMirror 6**, loaded only when an editor is shown (a separate ~195 KB
  gzip chunk, also cached for offline use). Syntax highlighting for Python and
  C/C++, line numbers, folding, bracket matching and auto-closing, multiple
  cursors, search and replace, autocompletion with MicroPython and Arduino API
  names, and the VS Code shortcuts (`Ctrl+F`, `Ctrl+H`, `Ctrl+G`, `Ctrl+D`,
  `Ctrl+/`, `Alt+↑/↓`, `Shift+Alt+↑/↓`, `Ctrl+Shift+K`, `Ctrl+Space`, `Ctrl+S`).
* **Python problems** in the gutter and the panel: unclosed brackets are marked
  on the bracket that opens them, plus brackets that close nothing and other
  syntax errors. C/C++ is highlighted only (Arduino macros would give false
  errors).
* Pasting works as before: an Arduino sketch pasted into the empty editor
  becomes `sketch/sketch.ino`, MicroPython stays `main.py`. *Analizar* builds
  the same deterministic plan as a folder or a ZIP, now with several files.
* **Editar en el editor**: a project loaded from GitHub, a ZIP or a folder opens
  in the editor (text files only) to retouch it and analyse it again. It asks
  before replacing code already in the editor.
* *Archivos* uses the same editor for files on the board; `Ctrl+S` saves to the
  board with the verified write.
* The draft is kept in this browser and restored on return. A status-bar switch
  keeps it in **this tab only** (`sessionStorage`) for shared computers, since
  code often holds Wi-Fi passwords.

## Security

* The strict CSP is unchanged (`style-src 'self'`, no `unsafe-inline`).
  CodeMirror's style library would insert a `<style>` tag; a Vite alias swaps it
  for a version that mounts the same rules in a constructable stylesheet inside
  a `codemirror` cascade layer. Checked in the browser with the production
  headers: no CSP violations.
* The editor sends code nowhere: the only request is the editor chunk itself,
  from the same origin.
* Draft contents are validated on restore (safe paths, size and file limits).

## Tests

1424 web tests (115 new), typecheck clean, offline build, 342 desktop tests.
Browser checks with the production CSP are listed in
`docs/PRUEBAS_FlashNode_3.1.md`.

## Not verified

Auto-closing brackets while typing (the browser automation inserts text without
key events; the extension is the stock one), Safari, and real-board saves from
*Archivos* (checked against the demo board).

# FlashNode 3.0.0

FlashNode Web becomes the main product: rebuilt, published at
https://flashnode.pages.dev, and with more features than the desktop app.

## Highlights

* **New web app** (Svelte 5, TypeScript, Vite): status bar, 3D board stage
  (Three.js, lazy-loaded; SVG fallback without WebGL or with reduced motion),
  board facts, tabs *Grabar, Proyecto, Archivos, Monitor, Prueba, Aula,
  Historial, Ajustes*, graphite and datasheet themes, IBM Plex fonts, mobile
  layout, demo mode with a simulated board (`?demo=esp32s3`).
* **Proyecto**: GitHub URL, ZIP, folder or pasted code → deterministic detection
  (release assets ranked per chip, ESP Web Tools manifests, `flasher_args.json`,
  MicroPython, CircuitPython, Arduino, PlatformIO, ESP-IDF) → configuration form
  with masked secrets → pin check for 8 chips → flash or upload. Release assets
  are checked against GitHub's published SHA-256.
* **Archivos**: MicroPython file manager over the raw REPL with verified writes,
  editor, run with live output, `mip` packages installed without Wi-Fi on the
  board, Wi-Fi setup and Improv.
* **Prueba**: board self-test (Wi-Fi, BLE, I2C, LED, RAM, flash, temperature)
  with a printable certificate and QR; fake/flashless flash detection (JEDEC ID
  and an optional deep test that always restores the flash).
* **Aula and Historial**: recipes with a trust summary, several boards at once,
  CSV report, share links and QR, "Flashear con FlashNode" badge, labels, flash
  history by MAC, backup restore.
* **AI, bring your own key** (optional; everything works with it off): Z.ai
  GLM-4.7-Flash first (free key), *Probar sin clave* on Cloudflare Workers AI,
  then SiliconFlow, Alibaba Qwen, OpenRouter, Gemini, Groq, Cerebras, Mistral,
  DeepSeek, Anthropic Claude (`claude-opus-5-5`), Ollama and LM Studio. Used to
  explain serial logs, analyse projects, propose config edits and pin fixes.
* **Desktop**: visual refresh (isometric board art, IBM Plex fonts, icons,
  technical labels).

## Security

* Keys are kept in memory unless "remember" is ticked (then AES-GCM with a
  non-extractable key in IndexedDB); secrets are replaced by placeholders before
  any AI request; AI output is schema-validated and never applied without
  confirmation.
* Cloudflare Pages Functions with strict allowlists: `/api/proxy` (GitHub
  release assets, zipballs, `*.github.io`, micropython.org), `/api/ai/relay`
  (Z.ai only), `/api/ai/free` (our origin only, per-IP quota, hard Workers AI
  cap).
* Strict CSP kept; a test checks that it lists every direct AI host.
* All four bundled MicroPython images now have a pinned SHA-256.
* Repository archives are treated as hostile (size and entry limits, zip-slip,
  symlinks, CRC).

## Fixes

* GitHub's signed release-asset redirects (percent-encoded query) are accepted
  by the proxy; the path rules are unchanged.
* Release images chosen in *Proyecto* can be downloaded on demand.
* After a new deploy, an open tab reloads once instead of failing to load a tab.

## Not verified

Real hardware for the 3.0 features (raw REPL, Improv, deep flash test,
multi-board flashing) and desktop scaling at 125–150 %.

# FlashNode 2.0.0

Custom firmware, a safety gate in front of every write, verified downloads, a
redesigned interface and a browser version.

## Highlights

* **Custom firmware**: flash a single `.bin` (the offset is suggested from the
  image: merged image → 0x0, application → 0x10000, bootloader-first → the
  chip's bootloader offset) or an ESP-IDF / PlatformIO build folder through its
  `flasher_args.json`.
* **Safety gate** before anything is written: the image header must name the
  detected chip; parts must be 4 KiB aligned, must not overlap, must fit in the
  board's flash and stay under 16 MiB; every file is re-hashed right before the
  write. The check runs when you press *Flash* and again after the flasher's
  own detection.
* **Verified MicroPython downloads**: pinned SHA-256 (ESP32, ESP32-C3),
  trust-on-first-use for ESP32-S2/S3, HTTPS only with no downgrade on redirect,
  size cap, atomic install, re-hash of the cache before each use, retries with
  backoff, one shared download when several boards need the same image.
* **FlashNode Web** (`web/`): the same workflow in Chrome/Edge through Web
  Serial and esptool-js — board card, MicroPython catalog or custom firmware,
  validation, erase option, write speed with fallback, MD5 verify, serial
  monitor / REPL, Spanish and English, offline PWA, strict CSP. Ready for
  Cloudflare Pages or Netlify (`web/DEPLOY.md`).
* **New desktop interface**: firmware panel (official / custom), light and dark
  themes with WCAG AA contrast, device rows with MAC, flash size, USB bridge and
  a Backup → Erase → Write → Verify → Done stage indicator, notifications,
  collapsible panel for small windows.
* **Job control**: *Stop* button (cancels every helper of the job; unfinished
  boards end as *Cancelled*), write speed 115200 / 460800 / 921600 with
  automatic fallback to 115200, optional full-flash **backup** before erasing,
  *Erase flash first* toggle.
* **Workshop mode**: boards plugged in after it is switched on are flashed
  automatically, once each per session. It is never restored on restart.
* **Reports**: *Export log* (`.txt`) and *Export report* (`.csv` with port,
  chip, MAC, firmware, SHA-256, offsets, baud and result; spreadsheet formulas
  neutralised).
* **Board details** read during identification: MAC address, flash size,
  revision, features, crystal.
* Preferences are saved (validated JSON in the user data folder).

## Fixes

* **ESP32-S2**: the MicroPython image is now written at **0x1000**, where the
  S2 ROM loads the bootloader from. 1.0.0 wrote it at 0x0 (S2 was not physically
  validated in 1.0.0). A test now checks every catalog offset against esptool's
  own bootloader offsets.
* Concurrent flashes of boards with the same chip no longer download the
  firmware into the same temporary file at the same time.
* Multi-part writes report one continuous percentage instead of restarting at
  0 for each part.

## Security

* The 1.0 "integrity check" that closed the application when the executable
  was renamed was removed (it protected nothing). It is replaced by real
  process hardening: on Windows the DLL search path is restricted to the
  application folder and System32 (the PyInstaller bundle folder stays
  registered; verified with a packaged build).
* Serial port names are checked against an allowlist before esptool is started.
* Build folders cannot reference files outside themselves.

## Validation

* 311 automated tests for the desktop application (was 71) and 110 for
  FlashNode Web, none needing hardware.
* The packaged application (PyInstaller one-folder) was built and started:
  helper self-test, window start-up with the hardened DLL search path.
* **Not yet validated on real hardware**: custom firmware, backup, fast baud
  rates, cancellation, board details and FlashNode Web were tested with
  automated tests and simulated boards only. Reports are very welcome.

## Known limitations

* ESP32-S2/S3 MicroPython images are trust-on-first-use until their SHA-256 is
  pinned.
* Unsigned executable and installer: SmartScreen may warn on first run.
* FlashNode Web needs Chrome or Edge on a desktop.

---

# FlashNode 1.0.0

First public release.

FlashNode is an open-source Windows desktop application that detects ESP32
boards over USB, identifies the chip, and erases, writes, verifies and resets
MicroPython firmware — with the flashing toolchain (esptool 5.2) bundled, so no
Python or esptool installation is needed to use it.

## Highlights

* Automatic device scanning and **exact chip identification** through esptool
  (`ESP32`, `ESP32-C3`, …); unknown and unsupported chips are shown as such and
  are never flashed with the wrong image.
* One-click job per board: **erase → write → verify → reset**, up to three
  boards in parallel, with per-device and overall progress taken from esptool's
  own write loop.
* Console with timestamps, severity and port column keeping esptool's full
  output; short, actionable error reasons in the device list (*Port busy*,
  *Port not found*, *No response*, *Unknown chip*, *Unsupported*).
* Safe lifecycle: the scanner pauses during a job, failed identifications are
  not retried every two seconds, and closing during a flash asks for
  confirmation and terminates the helper processes.
* Native **Windows installer** (per-user by default, no administrator rights;
  all-users install available), one-folder packaging that starts in about two
  seconds, clean in-place upgrades and uninstall.
* Dark, keyboard-navigable interface built with PySide6 / Qt 6.

## Verified hardware

* **ESP32-D0WD-V3** (revision v3.1, 4 MB flash) on a **CH340** USB-to-serial
  adapter.

ESP32-S2, ESP32-S3 and ESP32-C3 are supported by the same code path but were
**not physically validated** for this release.

## MicroPython validation

The official `ESP32_GENERIC-20241025-v1.24.0` image was flashed at offset
0x1000 four times during validation (from the source tree, from the packaged
application and from the installed application). Each time the flash was fully
erased (a marker file placed on the MicroPython filesystem beforehand was gone
afterwards), esptool verified the written data, the board was reset and booted
into the MicroPython v1.24.0 REPL.

## Packaging and installer

* `FlashNode_Setup_1.0.0.exe` (Inno Setup 6): installs to the per-user
  Programs folder by default; upgrades replace the previous version in place
  and remove stale runtime files; uninstall removes the application, shortcuts
  and registry entry and leaves the small firmware cache in
  `%LOCALAPPDATA%\FlashNode`.
* Application version comes from `version.json` and is embedded in the
  executable's version resource and the installer.
* Firmware images are downloaded from micropython.org on first use and cached.
* The installer and executable are **not code-signed**.

## Reliability validation

Real-hardware checks: port held by another program (identification reports
*Port busy*; a flash attempt fails before erasing), missing firmware file
(clear esptool error, board recoverable), application closed at 20 % of a
write (confirmation dialog, helper terminated, port released, board recovered
by flashing again), repeated flashing, no leftover processes after closing.

## Testing

71 automated tests (unittest, no hardware required) covering chip
identification against real esptool output, the flashing sequence, workers,
the controller driving the real window, UI state machines, the updater and
the real esptool helper process. Visual QA at several window sizes and 150 %
display scaling.

## Known limitations

* Only ESP32 (D0WD-V3) was physically validated; multi-board jobs were
  validated in simulation only (one board was available).
* Writes run at esptool's default 115200 baud (~100 s for the 1.7 MB image).
* Unsigned executable and installer: SmartScreen may warn on first run.
* The optional update check is disabled until a manifest URL is configured.

## Feedback

Suggestions, bug reports, test results from other boards and collaboration
proposals: **carlosaalain@gmail.com** or GitHub Issues.
