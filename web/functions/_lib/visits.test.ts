import { describe, expect, it } from 'vitest';
import { browserOf, campaignOf, deviceOf, isPageView, languageOf, recordVisit, referrerOf, visitPoint, type DataPoint } from './visits';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

function nav(url: string, headers: Record<string, string> = {}, method = 'GET'): Request {
  return new Request(url, {
    method,
    headers: { 'user-agent': CHROME, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', accept: 'text/html', ...headers },
  });
}

describe('which requests count', () => {
  it('a person opening the public site counts', () => {
    expect(isPageView(nav('https://flashnode.pages.dev/'))).toBe(true);
    expect(isPageView(nav('https://flashnode.pages.dev/index.html?demo=esp32s3'))).toBe(true);
    // Older browsers without Sec-Fetch-*: an HTML request still counts.
    expect(isPageView(new Request('https://flashnode.pages.dev/', { headers: { 'user-agent': CHROME, accept: 'text/html' } }))).toBe(true);
  });

  it.each([
    ['previews', nav('https://28a7d950.flashnode.pages.dev/')],
    ['local runs', nav('http://localhost:4173/')],
    ['the API', nav('https://flashnode.pages.dev/api/proxy?url=x')],
    ['assets', nav('https://flashnode.pages.dev/assets/index.js')],
    ['the service worker', nav('https://flashnode.pages.dev/sw.js')],
    ['POST', nav('https://flashnode.pages.dev/', {}, 'POST')],
    ['fetches from scripts', nav('https://flashnode.pages.dev/', { 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' })],
    ['iframes', nav('https://flashnode.pages.dev/', { 'sec-fetch-dest': 'iframe' })],
    ['prefetches', nav('https://flashnode.pages.dev/', { 'sec-purpose': 'prefetch' })],
    ['old prefetches', nav('https://flashnode.pages.dev/', { purpose: 'prefetch' })],
    ['non-HTML without Sec-Fetch', new Request('https://flashnode.pages.dev/', { headers: { 'user-agent': CHROME, accept: 'application/json' } })],
    ['no user agent', nav('https://flashnode.pages.dev/', { 'user-agent': '' })],
    ['Googlebot', nav('https://flashnode.pages.dev/', { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' })],
    ['headless Chrome', nav('https://flashnode.pages.dev/', { 'user-agent': CHROME.replace('Chrome', 'HeadlessChrome') })],
    ['curl', nav('https://flashnode.pages.dev/', { 'user-agent': 'curl/8.9.1' })],
    ['link previews', nav('https://flashnode.pages.dev/', { 'user-agent': 'facebookexternalhit/1.1' })],
  ])('does not count %s', (_label, request) => {
    expect(isPageView(request)).toBe(false);
  });
});

describe('what is recorded', () => {
  it('only coarse fields: country, referring site, browser family, device, language, demo, campaign', () => {
    const point = visitPoint(
      nav('https://flashnode.pages.dev/?demo=esp32s3&ref=HN', {
        referer: 'https://news.ycombinator.com/item?id=123&secret=abc',
        'accept-language': 'es-MX,es;q=0.9,en;q=0.8',
        'cf-connecting-ip': '203.0.113.7',
        'x-forwarded-for': '203.0.113.7',
        cookie: 'session=abc',
      }),
      'MX',
    );
    expect(point).toEqual<DataPoint>({ indexes: ['visit'], blobs: ['MX', 'news.ycombinator.com', 'Chrome', 'desktop', 'es', '1', 'hn'], doubles: [1] });
    const stored = JSON.stringify(point);
    for (const secret of ['203.0.113.7', 'item?id', 'secret', 'session', 'Windows', '141.0']) expect(stored).not.toContain(secret);
  });

  it('a phone with no referrer and an unknown country', () => {
    expect(visitPoint(nav('https://flashnode.pages.dev/', { 'user-agent': IPHONE }), undefined)?.blobs).toEqual(['XX', '', 'Safari', 'mobile', 'other', '0', '']);
  });

  it('browser families', () => {
    expect(browserOf(CHROME)).toBe('Chrome');
    expect(browserOf(CHROME + ' Edg/141.0')).toBe('Edge');
    expect(browserOf(CHROME + ' OPR/120.0')).toBe('Opera');
    expect(browserOf('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('Firefox');
    expect(browserOf(IPHONE)).toBe('Safari');
    expect(browserOf('Mozilla/5.0 (Linux; Android 15) SamsungBrowser/27.0 Chrome/130 Mobile Safari/537.36')).toBe('Samsung');
    expect(browserOf('Lynx/2.9')).toBe('Other');
  });

  it('device prefers the Client Hint, then the user agent', () => {
    expect(deviceOf(CHROME, '?1')).toBe('mobile');
    expect(deviceOf(IPHONE, '?0')).toBe('desktop');
    expect(deviceOf(IPHONE, null)).toBe('mobile');
    expect(deviceOf(CHROME, null)).toBe('desktop');
  });

  it('language', () => {
    expect(languageOf('en-US,en;q=0.9')).toBe('en');
    expect(languageOf('ES')).toBe('es');
    expect(languageOf('pt-BR')).toBe('other');
    expect(languageOf(null)).toBe('other');
  });

  it('referrer: host only, no www, nothing for direct visits or FlashNode itself, nothing malformed', () => {
    expect(referrerOf('https://www.reddit.com/r/esp32/comments/x', 'flashnode.pages.dev')).toBe('reddit.com');
    expect(referrerOf('android-app://com.reddit.frontpage/', 'flashnode.pages.dev')).toBe('com.reddit.frontpage');
    expect(referrerOf('https://flashnode.pages.dev/#/proyecto', 'flashnode.pages.dev')).toBe('');
    expect(referrerOf('https://abc.flashnode.pages.dev/', 'flashnode.pages.dev')).toBe('');
    expect(referrerOf(null, 'flashnode.pages.dev')).toBe('');
    expect(referrerOf('not a url', 'flashnode.pages.dev')).toBe('');
    expect(referrerOf('https://xn--<script>.com/', 'flashnode.pages.dev')).toBe('');
  });

  it('campaign tag: short and safe only', () => {
    const c = (q: string) => campaignOf(new URL(`https://flashnode.pages.dev/${q}`));
    expect(c('?ref=hn')).toBe('hn');
    expect(c('?utm_source=Reddit')).toBe('reddit');
    expect(c('?ref=<img src=x>')).toBe('');
    expect(c('?ref=' + 'a'.repeat(33))).toBe('');
    expect(c('')).toBe('');
  });
});

describe('recording', () => {
  it('writes one point per page view, nothing otherwise, and never throws', () => {
    const points: DataPoint[] = [];
    const sink = { writeDataPoint: (p: DataPoint) => points.push(p) };
    recordVisit(nav('https://flashnode.pages.dev/'), sink, 'US');
    recordVisit(nav('https://flashnode.pages.dev/api/proxy'), sink, 'US');
    expect(points).toHaveLength(1);
    expect(() => recordVisit(nav('https://flashnode.pages.dev/'), undefined, 'US')).not.toThrow();
    const broken = { writeDataPoint: () => { throw new Error('quota'); } };
    expect(() => recordVisit(nav('https://flashnode.pages.dev/'), broken, 'US')).not.toThrow();
  });
});
