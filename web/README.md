# FlashNode Web

Browser version of [FlashNode](https://github.com/gttealainctorw/FlashNode): flash
MicroPython or your own firmware to an ESP32 board over USB, then talk to it in a
built-in serial monitor / REPL. Everything runs locally in the page; nothing is sent
anywhere. MIT licensed.

* Vite + TypeScript (strict), **no UI framework**, no CSS framework.
* [`esptool-js`](https://github.com/espressif/esptool-js) 0.7 (Espressif, Apache-2.0) over the **Web Serial API**.
* Vitest for the pure logic. Spanish and English UI, dark/light theme, installable PWA.
* Self-hosted: no CDN, no web fonts, no analytics, no third-party scripts.

## Commands

```bash
npm install
npm run dev              # dev server (no CSP headers)
npm run fetch-firmware   # download + verify the MicroPython images into public/firmware/
npm run build            # fetch-firmware && tsc && vite build   -> dist/
npm run build:offline    # tsc && vite build (no network; the catalog may be empty)
npm run preview          # serve dist/ with the headers of public/_headers (CSP included)
npm test                 # vitest
npm run typecheck
```

Node 22+. Web Serial needs a secure context: `https://` or `http://localhost`.

## Browser support

Chrome and Edge on desktop (Windows, macOS, Linux, ChromeOS). Firefox, Safari and
mobile browsers do not implement Web Serial; the page detects `'serial' in navigator`
and shows a "Use Chrome or Edge on desktop" card instead.

## How it works

1. **Connect** — `navigator.serial.requestPort()`, then esptool-js resets the board
   into the ROM bootloader, uploads the stub and reads chip, revision, features, MAC,
   crystal and flash size (the USB bridge is named from the vendor id).
2. **Choose firmware** — MicroPython catalog (images served from `/firmware/`) or custom
   files: one `.bin` + offset, several parts, or a dropped build folder with
   `flasher_args.json`.
3. **Validate** — pure checks before any write (see below). Catalog images are
   re-hashed in the browser with `crypto.subtle` and compared with the pinned SHA-256.
4. **Flash** — optional chip erase, compressed write with per-part progress, MD5
   verification against the flash, hard reset. 460800 baud by default; if it fails the
   whole job is retried once at 115200.
5. **Monitor** — esptool-js releases the port (`transport.disconnect()`), a separate
   `SerialMonitor` reopens it at 115200: output, line input, Ctrl-C / Ctrl-D, RTS reset.

## Architecture

```
src/
  main.ts            bootstrap: DOM skeleton, mounts views, registers the service worker
  store.ts           app state + tiny topic pub/sub (no framework)
  actions.ts         application logic: connect, catalog, custom rows, plan, flash, monitor
  catalog.ts         known MicroPython images + catalog.json cross-checks + hash comparison
  i18n.ts            all strings (es/en), language detection, t()
  lib/               PURE, unit-tested logic
    image.ts         ESP image / plan validation, offset suggestions
    chips.ts         chip table (IMAGE_CHIP_ID, bootloader offsets, USB vendors)
    flasherArgs.ts   flasher_args.json parsing, safe paths, file matching
    offsets.ts       hex offset parsing / formatting
    hash.ts, md5.ts  SHA-256 (SubtleCrypto) and a tiny MD5 for flash verification
    term.ts          text-only terminal model for serial output
    errors.ts        error classification, log.ts logger
  lib/device.ts      THIN ADAPTER around esptool-js (the only file that talks to hardware)
  lib/monitor.ts     serial monitor over a Web Serial port
  ui/                plain DOM views (dom.ts helper never uses innerHTML or style attributes)
public/              _headers, sw.js, manifest, icons, .well-known/security.txt, firmware/
scripts/             fetch-firmware.mjs (build time), make-icons.mjs
firmware.sources.json  catalog source of truth (shared by the script and the app)
firmware.lock.json     trust-on-first-use hashes for images that are not pinned yet
```

### Validation (`src/lib/image.ts`)

Magic `0xE9`, segment count (1–16), segment table walked to detect truncated images,
chip id read from bytes 12–13 of the image header and compared with the connected chip
(**mismatch blocks flashing**), merged images (0xFF padding up to the bootloader
header, e.g. `0x1000` on classic ESP32), partition tables (`0xAA50`) and data parts
(size/alignment only), 4 KiB alignment, no overlaps, fits the detected flash, each
file ≤ 16 MiB. IMAGE_CHIP_ID and bootloader offsets follow esptool 5.x; a test checks
that every catalog offset equals the bootloader offset of its chip.

## Security notes

* `public/_headers` (Cloudflare Pages / Netlify): strict CSP (`default-src 'self'`, no
  inline script or style), `nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy`
  allowing only `serial`, COOP, HSTS, immutable caching for hashed assets.
* The build emits no inline script or style; styling from JS uses classes and CSS custom
  properties (`style.setProperty`), never `style="…"` attributes. The pre-paint theme
  script is a same-origin file (`/theme-init.js`).
* No `innerHTML` with dynamic data (file names, chip strings, serial output are always
  text nodes / `textContent`); a test greps the source for banned APIs.
* Firmware is only fetched from `/firmware/<file>` for files named in
  `firmware.sources.json`. No URL, query or hash parameter can select a firmware URL
  (`#catalog=<id>` only matches known ids).
* `flasher_args.json` paths are never opened; they are matched against files the user
  dropped, and absolute paths, drive letters and `..` are rejected.
* The fetch script refuses https→http redirects and files over 8 MiB, and fails the
  build on a SHA-256 mismatch (but not when the network is simply unavailable).
* Service worker: same-origin GET only, never caches opaque/partial/error responses.
* Vulnerability reports: see `public/.well-known/security.txt`.

## Deploying

See [`DEPLOY.md`](DEPLOY.md) (Spanish) for Cloudflare Pages and Netlify.

## Not verified without hardware

Real flashing, chip detection, baud fallback, hard reset and the REPL have been
exercised only through unit tests, a mocked serial port and a stubbed device adapter.
Test with at least one real board per chip family before announcing support.
