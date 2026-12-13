import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('Cloudflare Pages configuration for the visit count', () => {
  it('Functions run only for the page and the API, so static assets never go through them', () => {
    const routes = JSON.parse(read('../public/_routes.json'));
    expect(routes.version).toBe(1);
    expect([...routes.include].sort()).toEqual(['/', '/api/*', '/index.html']);
    expect(routes.exclude).toEqual([]);
  });

  it('the Analytics Engine binding is declared for the dataset the dashboard reads', () => {
    expect(read('../wrangler.toml')).toMatch(/\[\[analytics_engine_datasets\]\]\s*\r?\nbinding = "VISITS"\s*\r?\ndataset = "flashnode_visits"/);
    expect(read('./stats.mjs')).toContain("DATASET = 'flashnode_visits'");
  });
});
