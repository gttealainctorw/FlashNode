import { describe, expect, it } from 'vitest';
import { breakdownSql, clampDays, columnChart, dailySql, DATASET, escapeHtml, FIELDS, fillDays, githubStats, labelFor, renderDashboard, webStats } from './stats.mjs';

const DAY = 86_400;
const NOW = Date.UTC(2026, 11, 13, 15) / 1000; // 13 Dec 2026, 15:00 UTC
const today = Math.floor(NOW / DAY) * DAY;

const web = {
  days: 7,
  daily: [
    { day: today - 2 * DAY, views: 12 },
    { day: today, views: 30 },
  ],
  breakdowns: {
    country: [{ key: 'MX', views: 20 }, { key: 'XX', views: 2 }],
    referrer: [{ key: '', views: 25 }, { key: 'news.ycombinator.com', views: 17 }],
    browser: [{ key: 'Chrome', views: 40 }],
    device: [{ key: 'desktop', views: 30 }, { key: 'mobile', views: 12 }],
    language: [{ key: 'es', views: 30 }],
    demo: [{ key: '1', views: 9 }],
    campaign: [{ key: 'hn', views: 10 }],
  },
};
const github = { stars: 6, forks: 0, views: { count: 59, uniques: 9, daily: [{ day: today - DAY, views: 53, uniques: 8 }] }, clones: { count: 48, uniques: 34 }, referrers: [{ key: 'reddit.com', views: 3 }], downloads: [{ tag: 'v3.0.0', installer: 2 }, { tag: 'v1.0.0', installer: 6 }] };

describe('queries', () => {
  it('read only the visit dataset, count with the sample interval and never take user input', () => {
    const daily = dailySql(30);
    expect(daily).toContain(`FROM ${DATASET}`);
    expect(daily).toContain('SUM(_sample_interval)');
    expect(daily).toContain("INTERVAL '30' DAY");
    for (const field of Object.keys(FIELDS)) expect(breakdownSql(field, 7)).toContain(`${FIELDS[field]} AS key`);
    expect(() => breakdownSql('blob1; DROP', 7)).toThrow();
  });

  it('the window is always a whole number of days between 1 and 90', () => {
    expect(clampDays(undefined)).toBe(30);
    expect(clampDays('7')).toBe(7);
    expect(clampDays('0')).toBe(1);
    expect(clampDays('500')).toBe(90);
    expect(clampDays("7' OR 1=1")).toBe(7);
  });

  it('sends the SQL to the account endpoint with the token, and reads string counts as numbers', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ data: [{ day: String(today), key: 'MX', views: '12' }] }), { status: 200 });
    };
    const out = await webStats({ accountId: 'acc', token: 'tok', days: 7, fetchImpl });
    expect(calls[0].url).toBe('https://api.cloudflare.com/client/v4/accounts/acc/analytics_engine/sql');
    expect(calls[0].init.headers.Authorization).toBe('Bearer tok');
    expect(calls).toHaveLength(1 + Object.keys(FIELDS).length);
    expect(out.daily[0].views).toBe(12);
  });

  it('explains missing credentials, API errors, and treats a not-yet-created dataset as zero visits', async () => {
    expect(await webStats({ days: 7 })).toEqual({ error: 'missing_credentials' });
    const denied = await webStats({ accountId: 'a', token: 't', days: 7, fetchImpl: async () => new Response('forbidden', { status: 403 }) });
    expect(denied.error).toContain('403');
    const empty = await webStats({ accountId: 'a', token: 't', days: 7, fetchImpl: async () => new Response('unknown table flashnode_visits', { status: 422 }) });
    expect(empty.daily).toEqual([]);
  });

  it('keeps GitHub numbers that work when others are refused', () => {
    const api = (path) => {
      if (path.includes('traffic')) throw new Error('403');
      if (path.endsWith('/releases?per_page=30')) return [{ tag_name: 'v1', assets: [{ name: 'a.exe', download_count: 4 }, { name: 'SHA256SUMS.txt', download_count: 9 }] }];
      return { stargazers_count: 3, forks_count: 1 };
    };
    const out = githubStats(api);
    expect(out.stars).toBe(3);
    expect(out.views).toBeUndefined();
    expect(out.downloads).toEqual([{ tag: 'v1', installer: 4 }]);
    expect(githubStats(() => { throw new Error('no gh'); })).toEqual({ error: 'gh_unavailable' });
  });
});

describe('dashboard page', () => {
  it('fills every day of the window, oldest first', () => {
    const days = fillDays(web.daily, 7, NOW);
    expect(days).toHaveLength(7);
    expect(days.at(-1)).toEqual({ day: today, views: 30 });
    expect(days.at(-3)).toEqual({ day: today - 2 * DAY, views: 12 });
    expect(days.filter((d) => d.views === 0)).toHaveLength(5);
  });

  it('labels values in Spanish', () => {
    expect(labelFor('country', 'MX')).toBe('México');
    expect(labelFor('country', 'XX')).toBe('Desconocido');
    expect(labelFor('referrer', '')).toContain('Directo');
    expect(labelFor('device', 'mobile')).toBe('Móvil');
    expect(labelFor('demo', '1')).toBe('Con ?demo');
  });

  it('shows the totals, the chart, the breakdowns and GitHub', () => {
    const html = renderDashboard({ web, github, generatedAt: new Date(NOW * 1000) });
    expect(html).toContain('Últimos 7 días');
    expect(html).toContain('<svg');
    expect(html).toContain('news.ycombinator.com');
    expect(html).toContain('México');
    expect(html).toContain('Descargas por versión');
    expect(html).toContain('noindex');
    expect(html).not.toMatch(/<script/i);
  });

  it('escapes everything that comes from outside (a referrer or tag cannot inject HTML)', () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe('&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
    const evil = { ...web, breakdowns: { ...web.breakdowns, referrer: [{ key: '<script>alert(1)</script>', views: 1 }] } };
    const html = renderDashboard({ web: evil, github: { ...github, referrers: [{ key: '"><img src=x>', views: 1 }], downloads: [{ tag: '<b>v</b>', installer: 1 }] } });
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x>');
    expect(html).not.toContain('<b>v</b>');
  });

  it('says what is missing instead of failing', () => {
    const html = renderDashboard({ web: { error: 'missing_credentials' }, github: { error: 'gh_unavailable' } });
    expect(html).toContain('CLOUDFLARE_STATS_TOKEN');
    expect(html).toContain('gh auth login');
  });

  it('every column has a hover target with a tooltip, and the chart has a table view', () => {
    const chart = columnChart(fillDays(web.daily, 7, NOW), { label: 'x' });
    expect(chart.match(/<rect class="hit"/g)).toHaveLength(7);
    expect(chart.match(/<title>/g)).toHaveLength(7);
    expect(chart).toContain('Ver como tabla');
  });
});
