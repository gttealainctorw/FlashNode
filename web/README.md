# FlashNode Web

Browser version of [FlashNode](https://github.com/gttealainctorw/FlashNode): flash
MicroPython or your own firmware to an ESP32 board over USB, turn a GitHub repository into
a working board, manage MicroPython files, test the board and flash a whole classroom, all
from Chrome or Edge. Flashing, files and tests run locally in the page. MIT licensed.

Live site: **https://flashnode.pages.dev**

* Svelte 5 (runes) + TypeScript (strict) + Vite. Vitest for the logic (1300+ tests).
* [`esptool-js`](https://github.com/espressif/esptool-js) 0.7 (Espressif, Apache-2.0) over the **Web Serial API**.
* Three.js for the 3D board stage (lazy-loaded; an SVG illustration replaces it without WebGL
  or with reduced motion).
* IBM Plex Sans / Mono (self-hosted through `@fontsource`, SIL OFL). No CDN, no cookies,
  no third-party scripts. Visits are counted anonymously on the server (`functions/_lib/visits.ts`).
* Cloudflare Pages Functions (`functions/`) for the three things a static page cannot do:
  a download proxy, an AI relay and the free AI tier, plus a middleware that counts page views
  (`public/_routes.json` keeps static assets out of Functions).

## Commands

```bash
npm install
npm run dev              # dev server (no CSP headers, no Functions)
npm run fetch-firmware   # download + verify the MicroPython images into public/firmware/
npm run build            # fetch-firmware && typecheck && vite build   -> dist/
npm run build:offline    # typecheck && vite build (no network; the catalog may be empty)
npm run preview          # serve dist/ with the headers of public/_headers (CSP included)
npm test                 # vitest: src/**, scripts/**, functions/**
npm run typecheck        # svelte-check + tsc (app) + tsc -p functions
```

Node 22+. Web Serial needs a secure context: `https://` or `http://localhost`.
`?demo=esp32s3` (or the **Probar sin placa** button) starts a simulated board, so every panel
can be tried without hardware.

## What it does

| Tab | What you can do |
|---|---|
| **Grabar** | MicroPython catalog (SHA-256 pinned) or your own `.bin` / build folder; safety gate (target chip, alignment, overlaps, size); erase, backup, baud with fallback, MD5 verify. |
| **Proyecto** | GitHub URL, ZIP, folder or pasted code → deterministic detection (release binaries, ESP Web Tools manifest, `flasher_args.json`, MicroPython, CircuitPython, Arduino, PlatformIO, ESP-IDF) → config form (secrets masked) → pin check per chip → flash or upload. Optional AI assistant on top. |
| **Archivos** | MicroPython file manager over the raw REPL (raw-paste), verified writes, editor, run/stop with live output, `mip` packages without Wi-Fi on the board, Wi-Fi setup and Improv. |
| **Monitor** | Serial monitor / REPL, plus a local diagnosis of crashes (Guru Meditation, brownout, reset reasons, tracebacks) with optional AI explanation. |
| **Prueba** | Board self-test (Wi-Fi, BLE, I2C scan, LED, RAM, flash, temperature) with a printable certificate and QR; fake/flashless flash detection (JEDEC ID + optional deep test that always restores). |
| **Aula** | Recipes (`.flashnode.json`) with a trust summary and fingerprint, several boards at once, CSV report, share links and QR, "Flashear con FlashNode" badge, printable labels. |
| **Historial** | Flash history by MAC (IndexedDB, this browser only), CSV/JSON export, backup restore with checks. |
| **Ajustes** | Theme (Grafito / Hoja técnica), language, baud, AI provider and keys. |

## AI (bring your own key)

The AI is optional; every deterministic check works with it off. Providers, in the order the
app suggests them:

1. **Z.ai GLM-4.7-Flash**: free key. Z.ai has no CORS, so requests go through `/api/ai/relay`.
2. **Probar sin clave**: GLM-4.7-Flash and Qwen3.8-27B (vision) on Cloudflare Workers AI,
   through `/api/ai/free`, with a per-IP daily quota.
3. SiliconFlow, Alibaba Model Studio (Qwen), OpenRouter (`:free` models), Google Gemini,
   Groq, Cerebras, Mistral, DeepSeek, Anthropic Claude (default `claude-opus-5-5`), and
   Ollama / LM Studio on `localhost`.

Keys stay in memory unless the user ticks "Recordar en este equipo". Then they are encrypted
with AES-GCM under a non-extractable key in IndexedDB. Secrets found in the code (Wi-Fi
passwords, tokens) are replaced by `{{PLACEHOLDERS}}` before anything is sent, and are restored
locally afterwards. Repository text is fenced as untrusted data. Every AI answer is
schema-validated, shown as a proposal or diff, and never applied without the user's confirmation.

## Architecture

```
src/
  main.ts, app/        shell: status bar, 3D stage, board facts, tab router, landing, bottom bar
  design/              tokens (graphite / datasheet themes), fonts, icons, base components
  panels/              one lazy-loaded Svelte panel per tab + its components
  state/               reactive stores (sessions, flash, project, mpy, ai, fleet, history, i18n…)
  i18n/                es (default) + en strings, one file per area
  three/               3D board stage (pure logic unit-tested; WebGL engine loaded on demand)
  lib/
    session/           SessionManager: one session per port, locks, Web Serial + simulated drivers
    device.ts          thin adapter around esptool-js
    image.ts, chips.ts, flasherArgs.ts, offsets.ts, hash.ts, md5.ts   validation core (pure)
    repo/              GitHub client, ZIP/folder readers, project detection, release picking, plans
    pins/              GPIO knowledge for ESP32, S2, S3, C3, C6, H2, C5, P4 (SOURCES.md)
    mpy/               raw REPL, files, Wi-Fi, Improv, board test, mip packages, simulator
    flashcheck/        JEDEC parsing and the deep flash test
    ai/                providers, chat client, keystore, redaction, prompts, schema, tasks
    fleet/             recipes, share links, QR, history, CSV, orchestrator, classroom, labels, restore, badge
functions/             Cloudflare Pages Functions (see below)
public/                _headers, sw.js, manifest, icons, badges, firmware/
scripts/               fetch-firmware.mjs (build time), make-icons.mjs
firmware.sources.json  MicroPython catalog source of truth (all images SHA-256 pinned)
```

## Pages Functions

| Route | Purpose | Limits |
|---|---|---|
| `GET /api/proxy?url=` | Release assets and zipballs from GitHub, `*.github.io`, `micropython.org/pi/v2` and `/resources/firmware` (they send no CORS headers). | Strict allowlist, manual redirects (5) to GitHub asset hosts only, 32 MiB, responses forced to `attachment` + sandbox CSP, cached. |
| `POST /api/ai/relay?target=` | Forwards an OpenAI-compatible request to `api.z.ai/api/paas/v4/…`. | Our origin only, 1 MiB body, only `Authorization`, `Content-Type` and `Accept` forwarded; nothing is logged or stored. |
| `POST /api/ai/free` | The free tier on the Workers AI binding `AI`. | 64 KB input, 1.5 MB image, 2048 output tokens, 40 requests per IP per day. Workers AI's free allocation is a hard cap on the Free plan. |

## Security notes

* `public/_headers`: strict CSP (`default-src 'self'`, no inline script or style, `connect-src`
  limited to our origin, GitHub, the AI providers that allow CORS and `localhost`), `nosniff`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy` allowing only `serial`, COOP, HSTS.
  A test checks that every direct AI host is in `connect-src` and that relayed hosts are not.
* No `{@html}`, `innerHTML` or `style="…"` with dynamic data; `security.test.ts` greps for them
  and for `fetch` outside the allowed wrappers.
* Firmware is only flashed after `lib/image.validatePlan`; catalog images are re-hashed in the
  browser; release assets are checked against GitHub's published SHA-256 when present.
* Repository archives are treated as hostile (entry count, total and per-file size, zip-slip,
  symlinks, CRC). PlatformIO `extra_scripts` are flagged.
* Generated MicroPython code never interpolates unescaped strings; Wi-Fi passwords are never
  written to `boot.py` or logs.
* Vulnerability reports: see `public/.well-known/security.txt`.

## Deploying

See [`DEPLOY.md`](DEPLOY.md) (Spanish) for Cloudflare Pages.

## Not verified without hardware

Real flashing, the raw REPL on real boards, Improv, the deep flash test and printing have been
exercised through unit tests, the simulated driver and the MicroPython simulator. Test with at
least one real board per chip family before announcing support for it.
