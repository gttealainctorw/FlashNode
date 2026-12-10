import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/** Files of /public that belong to the offline app shell (hashed assets are added from the bundle). */
const SHELL_PUBLIC_FILES = [
  '/',
  '/manifest.webmanifest',
  '/theme-init.js',
  '/icon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
];

/** Fills the precache list and the cache version into dist/sw.js after the bundle is written. */
function serviceWorkerPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'flashnode-sw',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle(_options, bundle) {
      const swPath = join(outDir, 'sw.js');
      if (!existsSync(swPath)) throw new Error('public/sw.js was not copied to the output');
      const optional = existsSync(join(outDir, 'firmware', 'catalog.json')) ? ['/firmware/catalog.json'] : [];
      const assets = Object.keys(bundle).filter((f) => /\.(js|css)$/.test(f)).map((f) => '/' + f);
      const precache = [...SHELL_PUBLIC_FILES, ...optional, ...assets].sort();
      const digest = createHash('sha256').update(precache.join('\n')).digest('hex').slice(0, 10);
      const version = `flashnode-${pkg.version}-${digest}`;
      let source = readFileSync(swPath, 'utf8');
      source = source
        .replace('__CACHE_VERSION__', version)
        .replace('/*__PRECACHE__*/ []', JSON.stringify(precache));
      if (source.includes('__CACHE_VERSION__') || source.includes('/*__PRECACHE__*/')) {
        throw new Error('sw.js placeholders were not replaced');
      }
      writeFileSync(swPath, source);
    },
  };
}

/** Lets `vite preview` send the same security headers as the production `_headers` file. */
function previewHeaders(): Record<string, string> {
  const file = new URL('./public/_headers', import.meta.url);
  if (!existsSync(file)) return {};
  const headers: Record<string, string> = {};
  let inGlobal = false;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      inGlobal = line.trim() === '/*';
      continue;
    }
    if (!inGlobal) continue;
    const idx = line.indexOf(':');
    if (idx > 0) headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return headers;
}

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [serviceWorkerPlugin()],
  build: {
    target: 'es2022',
    // Everything stays in separate same-origin files: no inline scripts/styles/data URIs (strict CSP).
    assetsInlineLimit: 0,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
  preview: { headers: previewHeaders() },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'],
  },
});
