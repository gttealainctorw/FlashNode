#!/usr/bin/env node
// Downloads the pinned MicroPython images into public/firmware/ and writes public/firmware/catalog.json.
//
//  * Source list: firmware.sources.json (shared with the app). Pinned SHA-256 => hard verification.
//  * Images without a pinned hash use trust-on-first-use: the hash is recorded in firmware.lock.json on
//    the first download and verified against that lock afterwards (a loud warning is printed each time).
//  * https only: an https -> http redirect is refused. Files larger than `maxBytes` are refused.
//  * A missing network never fails the build: the catalog simply lists the images that are present.
//  * A SHA-256 MISMATCH does fail the build (exit code 1): that is a security event, not an outage.
//
// Env: FIRMWARE_BASE_URL (override the download base; https only, or http on loopback for tests),
//      FLASHNODE_SKIP_FETCH=1 (never touch the network, only catalog what is already in public/firmware).
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 90_000;
const HEX64 = /^[0-9a-f]{64}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.bin$/;

export const isLoopback = (host) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';

/** Redirects may stay on https, or follow http -> https; never downgrade, and only http on loopback hosts. */
export function isRedirectAllowed(from, to) {
  const a = new URL(from);
  const b = new URL(to);
  if (b.protocol === 'https:') return true;
  if (b.protocol === 'http:' && isLoopback(b.hostname) && (a.protocol === 'http:' || isLoopback(a.hostname))) return true;
  return false;
}

export function parseOffset(text) {
  const s = String(text).trim();
  if (/^0x[0-9a-f]+$/i.test(s)) return parseInt(s.slice(2), 16);
  if (/^[0-9]+$/.test(s)) return parseInt(s, 10);
  throw new Error(`bad offset: ${text}`);
}

export function loadSources(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(raw.images)) throw new Error('firmware.sources.json: "images" must be an array');
  for (const img of raw.images) {
    if (!FILE_NAME.test(img.file)) throw new Error(`firmware.sources.json: bad file name ${img.file}`);
    if (img.sha256 !== null && !HEX64.test(img.sha256)) throw new Error(`firmware.sources.json: bad sha256 for ${img.file}`);
    parseOffset(img.offset);
  }
  return raw;
}

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Streams `url` to `dest` (a .part file), following safe redirects and enforcing the size cap. */
export async function download(url, dest, maxBytes, fetchImpl = fetch) {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) {
      throw new Error(`refusing non-https URL: ${current}`);
    }
    const res = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`redirect without Location from ${current}`);
      const next = new URL(location, current).toString();
      if (!isRedirectAllowed(current, next)) throw new Error(`refusing redirect ${current} -> ${next}`);
      current = next;
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${current}`);
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > maxBytes) throw new Error(`file too large (${declared} > ${maxBytes} bytes)`);
    const out = createWriteStream(dest);
    let received = 0;
    try {
      for await (const chunk of res.body) {
        received += chunk.length;
        if (received > maxBytes) throw new Error(`file too large (> ${maxBytes} bytes)`);
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      }
      await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    } catch (e) {
      out.destroy();
      rmSync(dest, { force: true });
      throw e;
    }
    return received;
  }
  throw new Error(`too many redirects for ${url}`);
}

const banner = (lines) => {
  const bar = '!'.repeat(78);
  console.warn(`\n${bar}\n${lines.map((l) => '!! ' + l).join('\n')}\n${bar}\n`);
};

export async function run({ root, env = process.env, fetchImpl = fetch, log = console } = {}) {
  const sources = loadSources(join(root, 'firmware.sources.json'));
  const lockPath = join(root, 'firmware.lock.json');
  const lock = existsSync(lockPath) ? JSON.parse(readFileSync(lockPath, 'utf8')) : { images: {} };
  lock.images ??= {};
  const dir = join(root, 'public', 'firmware');
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (f.endsWith('.part')) rmSync(join(dir, f), { force: true });

  const base = env.FIRMWARE_BASE_URL ?? sources.baseUrl;
  const baseUrl = new URL(base);
  if (baseUrl.protocol !== 'https:' && !(baseUrl.protocol === 'http:' && isLoopback(baseUrl.hostname))) {
    throw new Error(`FIRMWARE_BASE_URL must be https (got ${base})`);
  }
  const skipNetwork = env.FLASHNODE_SKIP_FETCH === '1';
  const maxBytes = sources.maxBytes ?? 8 * 1024 * 1024;

  const catalog = [];
  let lockChanged = false;
  let failed = false;

  for (const img of sources.images) {
    const path = join(dir, img.file);
    const offset = parseOffset(img.offset);
    let present = existsSync(path);

    if (present && statSync(path).size > maxBytes) {
      log.warn(`[firmware] ${img.file}: larger than ${maxBytes} bytes, removing`);
      rmSync(path, { force: true });
      present = false;
    }

    if (!present) {
      if (skipNetwork) {
        log.warn(`[firmware] ${img.file}: not present and FLASHNODE_SKIP_FETCH=1; leaving it out of the catalog`);
        continue;
      }
      const part = path + '.part';
      try {
        log.log(`[firmware] downloading ${img.file}`);
        const size = await download(new URL(img.file, baseUrl).toString(), part, maxBytes, fetchImpl);
        renameSync(part, path);
        present = true;
        log.log(`[firmware] ${img.file}: ${size} bytes`);
      } catch (e) {
        rmSync(part, { force: true });
        log.warn(`[firmware] ${img.file}: not bundled (${e instanceof Error ? e.message : e}). The site will tell users to use Custom firmware.`);
        continue;
      }
    }

    const actual = sha256File(path);
    const expected = img.sha256 ?? lock.images[img.file] ?? null;
    if (expected && actual !== expected) {
      rmSync(path, { force: true });
      banner([
        `SHA-256 MISMATCH for ${img.file}`,
        `expected ${expected} (${img.sha256 ? 'pinned in firmware.sources.json' : 'recorded in firmware.lock.json'})`,
        `actual   ${actual}`,
        'The file was deleted and the build is aborted. Do not ship this image.',
      ]);
      failed = true;
      continue;
    }
    if (!expected) {
      lock.images[img.file] = actual;
      lockChanged = true;
      banner([
        `TRUST ON FIRST USE: ${img.file} has no pinned SHA-256.`,
        `Recorded in firmware.lock.json: ${actual}`,
        'Compare it with an independent source and pin it in firmware.sources.json.',
      ]);
    } else if (!img.sha256) {
      log.warn(`[firmware] ${img.file}: verified against firmware.lock.json only (not pinned in firmware.sources.json)`);
    }

    catalog.push({ chip: img.chip, version: img.version, file: img.file, offset, sha256: actual, size: statSync(path).size });
  }

  if (lockChanged) {
    writeFileSync(
      lockPath,
      JSON.stringify({ $comment: 'Trust-on-first-use hashes for images that are not pinned in firmware.sources.json.', images: lock.images }, null, 2) + '\n',
    );
  }
  writeFileSync(join(dir, 'catalog.json'), JSON.stringify({ schema: 1, images: catalog }, null, 2) + '\n');
  log.log(`[firmware] catalog.json: ${catalog.length}/${sources.images.length} image(s) bundled`);
  return { catalog, failed };
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  run({ root })
    .then(({ failed }) => {
      if (failed) process.exit(1);
    })
    .catch((e) => {
      // Unexpected problem in the script itself (bad config): fail loudly. Network trouble never reaches here.
      console.error(`[firmware] ${e instanceof Error ? e.stack : e}`);
      process.exit(1);
    });
}
