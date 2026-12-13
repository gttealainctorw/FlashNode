import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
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
      // Lazy chunks that pull in Three.js stay out of the install-time precache (they are cached on first use by
      // the runtime cache-first rule), so the offline shell stays small and the 3D stage never blocks first paint.
      const lazyThree = new Set(
        Object.values(bundle)
          .filter((c) => c.type === 'chunk' && !c.isEntry && Object.keys(c.modules).some((m) => /[\/]node_modules[\/]three[\/]/.test(m)))
          .map((c) => c.fileName),
      );
      const assets = Object.keys(bundle)
        .filter((f) => /\.(js|css|woff2)$/.test(f) && !lazyThree.has(f))
        .map((f) => '/' + f);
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
      // The page carries the same build id, so it can tell its own service worker from a newer deploy's.
      const htmlPath = join(outDir, 'index.html');
      const html = readFileSync(htmlPath, 'utf8');
      if (!html.includes('</head>')) throw new Error('index.html has no </head>');
      writeFileSync(htmlPath, html.replace('</head>', `  <meta name="flashnode-build" content="${version}">\n  </head>`));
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

/**
 * CodeMirror's `style-mod` mounts its base theme in a `<style>` tag, which the strict CSP blocks. The bare import is
 * redirected to a drop-in that uses a constructable stylesheet (src/lib/editor/styleMod.ts), which in turn reaches the
 * original module through `style-mod-upstream`.
 */
const STYLE_MOD_UPSTREAM = fileURLToPath(new URL('./node_modules/style-mod/src/style-mod.js', import.meta.url));
if (!existsSync(STYLE_MOD_UPSTREAM)) throw new Error('style-mod not found: run npm install');
const styleModAlias = [
  { find: /^style-mod$/, replacement: fileURLToPath(new URL('./src/lib/editor/styleMod.ts', import.meta.url)) },
  { find: /^style-mod-upstream$/, replacement: STYLE_MOD_UPSTREAM },
];

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: { alias: styleModAlias },
  plugins: [svelte(), svelteTesting(), serviceWorkerPlugin()],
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
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs', 'functions/**/*.test.ts'],
  },
});
