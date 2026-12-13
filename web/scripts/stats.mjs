#!/usr/bin/env node
/**
 * FlashNode dashboard: page views of flashnode.pages.dev (anonymous count, functions/_lib/visits.ts) and GitHub
 * numbers (stars, repository traffic, downloads), written to a private HTML page on this computer.
 *
 *   npm run stats              writes stats-out/dashboard.html
 *   npm run stats -- --open    and opens it
 *   npm run stats -- --days 7  shorter window for the web counts (1-90, default 30)
 *
 * Web visits need two environment variables (see DEPLOY.md, "Visitas"):
 *   CLOUDFLARE_ACCOUNT_ID   the Cloudflare account id
 *   CLOUDFLARE_STATS_TOKEN  an API token with only "Account > Account Analytics > Read"
 * GitHub numbers use the GitHub CLI (`gh auth login`); repository traffic needs push access.
 * Without either, that part of the page says so and the rest still works. Nothing here writes anywhere but stats-out/.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATASET = 'flashnode_visits';
export const REPO = 'gttealainctorw/FlashNode';
const OUT_DIR = new URL('../stats-out/', import.meta.url);

/** Column of each field written by functions/_lib/visits.ts. */
export const FIELDS = {
  country: 'blob1',
  referrer: 'blob2',
  browser: 'blob3',
  device: 'blob4',
  language: 'blob5',
  demo: 'blob6',
  campaign: 'blob7',
};

const DAY = 86_400;

function window(days) {
  return `index1 = 'visit' AND timestamp > NOW() - INTERVAL '${days}' DAY`;
}

/** Page views per UTC day. Counts use SUM(_sample_interval): Analytics Engine may sample. */
export function dailySql(days) {
  return `SELECT intDiv(toUInt32(timestamp), ${DAY}) * ${DAY} AS day, SUM(_sample_interval) AS views FROM ${DATASET} WHERE ${window(days)} GROUP BY day ORDER BY day FORMAT JSON`;
}

export function breakdownSql(field, days, limit = 10) {
  const column = FIELDS[field];
  if (!column) throw new Error(`unknown field ${field}`);
  return `SELECT ${column} AS key, SUM(_sample_interval) AS views FROM ${DATASET} WHERE ${window(days)} GROUP BY key ORDER BY views DESC LIMIT ${limit} FORMAT JSON`;
}

export function clampDays(value) {
  const n = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? Math.min(90, Math.max(1, n)) : 30;
}

async function cloudflare(sql, { accountId, token, fetchImpl = fetch }) {
  const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/analytics_engine/sql`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: sql,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Cloudflare ${response.status}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text);
  return (json.data ?? []).map((row) => ({ ...row, views: Number(row.views) || 0 }));
}

/** Web numbers, or { error } with the reason they are missing. */
export async function webStats({ accountId, token, days, fetchImpl }) {
  if (!accountId || !token) return { error: 'missing_credentials' };
  try {
    const q = (sql) => cloudflare(sql, { accountId, token, fetchImpl });
    const [daily, ...parts] = await Promise.all([q(dailySql(days)), ...Object.keys(FIELDS).map((f) => q(breakdownSql(f, days)))]);
    const breakdowns = Object.fromEntries(Object.keys(FIELDS).map((f, i) => [f, parts[i].map((r) => ({ key: String(r.key ?? ''), views: r.views }))]));
    return { days, daily: daily.map((r) => ({ day: Number(r.day), views: r.views })), breakdowns };
  } catch (error) {
    // A table that does not exist yet means nothing was counted so far (the dataset is created on the first write).
    const message = String(error instanceof Error ? error.message : error);
    if (/unknown table|does not exist|UNKNOWN_TABLE/i.test(message)) return { days, daily: [], breakdowns: Object.fromEntries(Object.keys(FIELDS).map((f) => [f, []])) };
    return { error: message.slice(0, 300) };
  }
}

function gh(path) {
  const out = execFileSync('gh', ['api', path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
  return JSON.parse(out);
}

/** GitHub numbers, each part on its own so one refusal (e.g. traffic without push access) keeps the rest. */
export function githubStats(api = gh) {
  const part = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  const repo = part(() => api(`repos/${REPO}`));
  const views = part(() => api(`repos/${REPO}/traffic/views`));
  const clones = part(() => api(`repos/${REPO}/traffic/clones`));
  const referrers = part(() => api(`repos/${REPO}/traffic/popular/referrers`));
  const releases = part(() => api(`repos/${REPO}/releases?per_page=30`));
  if (!repo && !views && !releases) return { error: 'gh_unavailable' };
  return {
    stars: repo?.stargazers_count,
    forks: repo?.forks_count,
    views: views && { count: views.count, uniques: views.uniques, daily: (views.views ?? []).map((v) => ({ day: Date.parse(v.timestamp) / 1000, views: v.count, uniques: v.uniques })) },
    clones: clones && { count: clones.count, uniques: clones.uniques },
    referrers: (referrers ?? []).map((r) => ({ key: String(r.referrer), views: r.count, uniques: r.uniques })),
    downloads: (releases ?? []).map((r) => ({
      tag: String(r.tag_name),
      installer: (r.assets ?? []).filter((a) => /\.(exe|msi|zip|dmg)$/i.test(a.name)).reduce((n, a) => n + (a.download_count ?? 0), 0),
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Rendering

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const fmt = new Intl.NumberFormat('es-MX');
const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? fmt.format(n) : '—');
const isoDay = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
const shortDay = (seconds) => {
  const d = new Date(seconds * 1000);
  return `${d.getUTCDate()} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][d.getUTCMonth()]}`;
};

/** One entry per UTC day of the window, oldest first, with 0 for days without visits. */
export function fillDays(rows, days, nowSeconds = Date.now() / 1000) {
  const today = Math.floor(nowSeconds / DAY) * DAY;
  const byDay = new Map(rows.map((r) => [Math.floor(r.day / DAY) * DAY, r.views]));
  return Array.from({ length: days }, (_, i) => {
    const day = today - (days - 1 - i) * DAY;
    return { day, views: byDay.get(day) ?? 0 };
  });
}

let regionNames;
function countryName(code) {
  if (code === 'XX' || !code) return 'Desconocido';
  try {
    regionNames ??= new Intl.DisplayNames(['es'], { type: 'region' });
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

export function labelFor(field, key) {
  switch (field) {
    case 'country':
      return countryName(key);
    case 'referrer':
      return key || 'Directo (sin sitio de origen)';
    case 'device':
      return { mobile: 'Móvil', desktop: 'Computadora' }[key] ?? key;
    case 'language':
      return { es: 'Español', en: 'Inglés', other: 'Otro' }[key] ?? key;
    case 'demo':
      return key === '1' ? 'Con ?demo' : 'Sin demo';
    case 'campaign':
      return key || '(sin etiqueta)';
    default:
      return key || '—';
  }
}

/** Column chart, one series. Each column has a full-height hover target with a tooltip (<title>). */
export function columnChart(points, { label, unit = 'visitas' }) {
  const W = 720;
  const H = 220;
  const pad = { top: 16, right: 8, bottom: 28, left: 36 };
  const max = Math.max(1, ...points.map((p) => p.views));
  const top = Math.max(4, Math.ceil(max / 4) * 4);
  const iw = W - pad.left - pad.right;
  const ih = H - pad.top - pad.bottom;
  const step = iw / Math.max(1, points.length);
  const bw = Math.max(2, step - 2); // 2px surface gap between columns
  const y = (v) => pad.top + ih - (v / top) * ih;
  const ticks = [0, top / 2, top];
  const every = Math.ceil(points.length / 8);
  const peak = points.reduce((best, p) => (p.views > (best?.views ?? 0) ? p : best), undefined);
  const parts = [];
  for (const t of ticks) {
    parts.push(`<line class="grid" x1="${pad.left}" x2="${W - pad.right}" y1="${y(t)}" y2="${y(t)}"/>`);
    parts.push(`<text class="tick" x="${pad.left - 6}" y="${y(t) + 4}" text-anchor="end">${num(t)}</text>`);
  }
  points.forEach((p, i) => {
    const x = pad.left + i * step + 1;
    const h = (p.views / top) * ih;
    const tip = `${shortDay(p.day)}: ${num(p.views)} ${unit}`;
    parts.push(`<g class="col"><title>${escapeHtml(tip)}</title><rect class="hit" x="${x - 1}" y="${pad.top}" width="${step}" height="${ih}"/>`);
    if (h > 0) {
      const r = Math.min(4, bw / 2, h);
      const yb = pad.top + ih;
      parts.push(`<path class="bar" d="M${x},${yb} V${yb - h + r} Q${x},${yb - h} ${x + r},${yb - h} H${x + bw - r} Q${x + bw},${yb - h} ${x + bw},${yb - h + r} V${yb} Z"/>`);
    }
    parts.push('</g>');
    // Anchored on the latest day, so the last label is always today and labels never collide.
    if ((points.length - 1 - i) % every === 0) {
      parts.push(`<text class="tick" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${escapeHtml(shortDay(p.day))}</text>`);
    }
  });
  if (peak && peak.views > 0) {
    const i = points.indexOf(peak);
    parts.push(`<text class="peak" x="${pad.left + i * step + 1 + bw / 2}" y="${y(peak.views) - 5}" text-anchor="middle">${num(peak.views)}</text>`);
  }
  parts.push(`<line class="axis" x1="${pad.left}" x2="${W - pad.right}" y1="${pad.top + ih}" y2="${pad.top + ih}"/>`);
  const table = `<details><summary>Ver como tabla</summary><table><thead><tr><th>Día (UTC)</th><th>${escapeHtml(unit)}</th></tr></thead><tbody>${points
    .map((p) => `<tr><td>${isoDay(p.day)}</td><td class="n">${num(p.views)}</td></tr>`)
    .join('')}</tbody></table></details>`;
  return `<figure><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(label)}">${parts.join('')}</svg>${table}</figure>`;
}

/** Ranked list: name, bar against the largest value, figure. */
export function meterList(title, field, rows) {
  if (!rows.length) return `<section class="panel"><h3>${escapeHtml(title)}</h3><p class="muted">Sin datos todavía.</p></section>`;
  const max = Math.max(1, ...rows.map((r) => r.views));
  const items = rows
    .map((r) => {
      const pct = Math.max(1, Math.round((r.views / max) * 100));
      return `<li><span class="name">${escapeHtml(labelFor(field, r.key))}</span><span class="track"><span class="fill w${pct}"></span></span><span class="n">${num(r.views)}</span></li>`;
    })
    .join('');
  return `<section class="panel"><h3>${escapeHtml(title)}</h3><ul class="meters">${items}</ul></section>`;
}

function tile(label, value, note = '') {
  return `<div class="tile"><span class="tl">${escapeHtml(label)}</span><span class="tv">${value}</span>${note ? `<span class="tn">${escapeHtml(note)}</span>` : ''}</div>`;
}

const WEB_ERRORS = {
  missing_credentials:
    'Faltan CLOUDFLARE_ACCOUNT_ID y CLOUDFLARE_STATS_TOKEN (token de solo lectura "Account Analytics: Read"). Ver web/DEPLOY.md, sección "Visitas".',
};

export function renderDashboard({ web, github, generatedAt = new Date() }) {
  const css = STYLE + Array.from({ length: 100 }, (_, i) => `.w${i + 1}{width:${i + 1}%}`).join('');
  const sections = [];

  // Web
  if (web.error) {
    sections.push(`<section class="block"><h2>Visitas a flashnode.pages.dev</h2><p class="warn">${escapeHtml(WEB_ERRORS[web.error] ?? `No se pudieron leer las visitas: ${web.error}`)}</p></section>`);
  } else {
    const days = fillDays(web.daily, web.days, generatedAt.getTime() / 1000);
    const total = days.reduce((n, d) => n + d.views, 0);
    const last7 = days.slice(-7).reduce((n, d) => n + d.views, 0);
    const today = days.at(-1)?.views ?? 0;
    const b = web.breakdowns;
    sections.push(`<section class="block"><h2>Visitas a flashnode.pages.dev</h2>
<div class="tiles">${tile('Hoy (UTC)', num(today))}${tile('Últimos 7 días', num(last7))}${tile(`Últimos ${web.days} días`, num(total))}</div>
${columnChart(days, { label: `Visitas por día, últimos ${web.days} días` })}
<div class="grid2">${meterList('De dónde llegan', 'referrer', b.referrer)}${meterList('Etiqueta del enlace (?ref=)', 'campaign', b.campaign)}${meterList('País', 'country', b.country)}${meterList('Navegador', 'browser', b.browser)}${meterList('Dispositivo', 'device', b.device)}${meterList('Idioma del navegador', 'language', b.language)}${meterList('Modo demo', 'demo', b.demo)}</div>
<p class="muted">Cada visita es una carga de la página por una persona (sin bots ni vistas previas). No se guardan IP, cookies ni identificadores: no hay forma de contar personas distintas. Los datos duran 3 meses.</p></section>`);
  }

  // GitHub
  if (github.error) {
    sections.push(`<section class="block"><h2>GitHub</h2><p class="warn">No se pudo usar la CLI de GitHub (gh). Inicia sesión con <code>gh auth login</code>.</p></section>`);
  } else {
    const dl = github.downloads.reduce((n, r) => n + r.installer, 0);
    const ghDays = github.views?.daily ?? [];
    sections.push(`<section class="block"><h2>GitHub · ${escapeHtml(REPO)}</h2>
<div class="tiles">${tile('Estrellas', num(github.stars))}${tile('Forks', num(github.forks))}${tile('Visitas al repo (14 días)', num(github.views?.count), github.views ? `${num(github.views.uniques)} personas` : 'requiere permiso de escritura')}${tile('Clones (14 días)', num(github.clones?.count), github.clones ? `${num(github.clones.uniques)} únicos` : '')}${tile('Descargas del instalador', num(dl), 'todas las versiones')}</div>
${ghDays.length ? columnChart(ghDays, { label: 'Visitas al repositorio por día, últimos 14 días' }) : ''}
<div class="grid2">${meterList('De dónde llegan al repo', 'referrer', github.referrers)}<section class="panel"><h3>Descargas por versión</h3>${
      github.downloads.length
        ? `<table><thead><tr><th>Versión</th><th>Instalador</th></tr></thead><tbody>${github.downloads.map((r) => `<tr><td>${escapeHtml(r.tag)}</td><td class="n">${num(r.installer)}</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">Sin releases.</p>'
    }</section></div></section>`);
  }

  const stamp = generatedAt.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>FlashNode · Tablero</title><style>${css}</style></head>
<body><header><h1>FlashNode · Tablero</h1><p class="muted">Generado el ${escapeHtml(stamp)} · <code>npm run stats</code> para actualizar</p></header>
<main>${sections.join('\n')}</main></body></html>
`;
}

const STYLE = `
:root{--bg:#0b0d10;--surface:#12161b;--border:#262d36;--text:#e8edf2;--text2:#9aa4ae;--mark:#ffb020;--mark-hover:#ffc04d;--warn:#ffb020;color-scheme:dark}
@media (prefers-color-scheme:light){:root{--bg:#f4f1ea;--surface:#fbf9f4;--border:#d8d2c4;--text:#1c1f24;--text2:#5f6168;--mark:#c2410c;--mark-hover:#a8360a;--warn:#a8360a;color-scheme:light}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
header,main{max-width:1100px;margin:0 auto;padding:16px 20px}h1{font-size:22px;margin:8px 0 0}h2{font-size:17px;margin:0 0 12px}h3{font-size:14px;margin:0 0 8px}
.block{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:16px;margin-bottom:16px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px}
.tile{border:1px solid var(--border);border-radius:6px;padding:10px 12px;display:flex;flex-direction:column}
.tl{font-size:12px;color:var(--text2)}.tv{font-size:28px;font-weight:600;font-variant-numeric:tabular-nums}.tn{font-size:12px;color:var(--text2)}
figure{margin:0 0 16px}svg{width:100%;height:auto;display:block}
.grid{stroke:var(--border);stroke-width:1}.axis{stroke:var(--text2);stroke-width:1}.tick{fill:var(--text2);font-size:11px}.peak{fill:var(--text);font-size:11px;font-weight:600}
.bar{fill:var(--mark)}.hit{fill:transparent}.col:hover .bar{fill:var(--mark-hover)}.col:hover .hit{fill:var(--border);opacity:.35}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
.panel{border:1px solid var(--border);border-radius:6px;padding:10px 12px}
.meters{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.meters li{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr) 4.5em;gap:8px;align-items:center;font-size:13px}
.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.track{height:8px;background:var(--border);border-radius:4px;overflow:hidden}.fill{display:block;height:100%;background:var(--mark);border-radius:4px}
.n{text-align:right;font-variant-numeric:tabular-nums}.muted{color:var(--text2);font-size:13px}.warn{color:var(--warn)}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid var(--border)}th:last-child,td.n{text-align:right}
details{margin-top:6px;font-size:13px}summary{cursor:pointer;color:var(--text2)}code{font-size:12px}
`;

// ---------------------------------------------------------------------------------------------------------------

async function main(argv) {
  const daysArg = argv.indexOf('--days');
  const days = clampDays(daysArg >= 0 ? argv[daysArg + 1] : undefined);
  const web = await webStats({ accountId: process.env.CLOUDFLARE_ACCOUNT_ID, token: process.env.CLOUDFLARE_STATS_TOKEN, days });
  const github = githubStats();
  mkdirSync(OUT_DIR, { recursive: true });
  const file = new URL('dashboard.html', OUT_DIR);
  writeFileSync(file, renderDashboard({ web, github }));
  const path = fileURLToPath(file);
  const total = web.error ? 'sin datos' : `${web.daily.reduce((n, d) => n + d.views, 0)} visitas en ${days} días`;
  console.log(`Web: ${web.error ? WEB_ERRORS[web.error] ?? web.error : total}`);
  console.log(`GitHub: ${github.error ? 'gh no disponible' : `${github.stars ?? '?'} estrellas`}`);
  console.log(`Tablero: ${path}`);
  if (argv.includes('--open')) {
    const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', path]] : process.platform === 'darwin' ? ['open', [path]] : ['xdg-open', [path]];
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
  }
}

const same = (a, b) => (process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b));
if (process.argv[1] && same(fileURLToPath(import.meta.url), process.argv[1])) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
