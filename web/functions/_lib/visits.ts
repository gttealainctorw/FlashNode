/**
 * Anonymous visit counting, done by the server: no script in the page, no cookie, nothing stored on the device.
 *
 * Each page load of the production site writes one data point to Workers Analytics Engine with coarse, non-identifying
 * fields only. Never stored: the IP address, the full user agent, the full referrer URL, or any identifier that could
 * link two visits. Analytics Engine keeps the data for three months.
 *
 *   index1   'visit'
 *   blob1    country (two letters from Cloudflare, 'XX' when unknown)
 *   blob2    referrer site (host name only, without "www."; '' for direct visits or links inside FlashNode)
 *   blob3    browser family (Chrome, Edge, Firefox, Safari, Opera, Samsung, Other)
 *   blob4    device (mobile or desktop)
 *   blob5    language preferred by the browser (es, en or other)
 *   blob6    demo mode in the link ('1' or '0')
 *   blob7    campaign tag from `?ref=` or `?utm_source=` (e.g. `hn`), lower case, at most 32 safe characters
 *   double1  1
 */

/** Only the public site is counted, never previews (`<hash>.flashnode.pages.dev`) or local runs. */
export const COUNTED_HOSTS: ReadonlySet<string> = new Set(['flashnode.pages.dev']);

export interface DataPoint {
  indexes: string[];
  blobs: string[];
  doubles: number[];
}

export interface VisitSink {
  writeDataPoint(point: DataPoint): void;
}

const BOT = /bot|crawl|spider|slurp|scrap|headless|lighthouse|pagespeed|preview|fetch|monitor|uptime|curl|wget|python|java\/|go-http|httpclient|okhttp|axios|node-fetch|undici|facebookexternalhit|embedly|whatsapp|telegram|discord|slack/i;

/** True for a page load by a person: GET, a document navigation (not a prefetch), the page itself, not a bot. */
export function isPageView(request: Request): boolean {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (!COUNTED_HOSTS.has(url.hostname)) return false;
  if (url.pathname !== '/' && url.pathname !== '/index.html') return false;
  const h = request.headers;
  const mode = h.get('sec-fetch-mode');
  const dest = h.get('sec-fetch-dest');
  if (mode !== null && mode !== 'navigate') return false;
  if (dest !== null && dest !== 'document') return false;
  if (mode === null && !(h.get('accept') ?? '').includes('text/html')) return false;
  const purpose = `${h.get('sec-purpose') ?? ''} ${h.get('purpose') ?? ''}`.toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('prerender')) return false;
  const ua = h.get('user-agent') ?? '';
  return ua.length > 0 && !BOT.test(ua);
}

export function browserOf(ua: string): string {
  if (/Edg\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/SamsungBrowser\//.test(ua)) return 'Samsung';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox';
  if (/Chrome\/|CriOS\/|Chromium\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return 'Safari';
  return 'Other';
}

export function deviceOf(ua: string, mobileHint: string | null): string {
  if (mobileHint === '?1') return 'mobile';
  if (mobileHint === '?0') return 'desktop';
  return /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? 'mobile' : 'desktop';
}

export function languageOf(acceptLanguage: string | null): string {
  const first = (acceptLanguage ?? '').split(',')[0]?.trim().slice(0, 2).toLowerCase() ?? '';
  return first === 'es' || first === 'en' ? first : 'other';
}

/** Host name of the referring site, or '' for direct visits and links from FlashNode itself. */
export function referrerOf(referer: string | null, ownHost: string): string {
  if (!referer) return '';
  let host: string;
  try {
    const url = new URL(referer);
    // Android apps send `android-app://com.example.app/`; keep the package name.
    host = url.protocol === 'android-app:' ? url.host || url.pathname.replace(/^\/+/, '').split('/')[0] || '' : url.hostname;
  } catch {
    return '';
  }
  host = host.toLowerCase().replace(/^www\./, '');
  if (!/^[a-z0-9.-]{1,100}$/.test(host)) return '';
  if (host === ownHost || host.endsWith('.flashnode.pages.dev')) return '';
  return host;
}

/** `?ref=hn` or `?utm_source=hn` → 'hn'; anything else → ''. */
export function campaignOf(url: URL): string {
  const raw = (url.searchParams.get('ref') ?? url.searchParams.get('utm_source') ?? '').trim().toLowerCase();
  return /^[a-z0-9._-]{1,32}$/.test(raw) ? raw : '';
}

export function countryOf(country: unknown): string {
  return typeof country === 'string' && /^[A-Z]{2}$/.test(country) ? country : 'XX';
}

/** The data point for a page view, or undefined when the request is not one. */
export function visitPoint(request: Request, country: unknown): DataPoint | undefined {
  if (!isPageView(request)) return undefined;
  const url = new URL(request.url);
  const h = request.headers;
  const ua = h.get('user-agent') ?? '';
  return {
    indexes: ['visit'],
    blobs: [
      countryOf(country),
      referrerOf(h.get('referer'), url.hostname),
      browserOf(ua),
      deviceOf(ua, h.get('sec-ch-ua-mobile')),
      languageOf(h.get('accept-language')),
      url.searchParams.has('demo') ? '1' : '0',
      campaignOf(url),
    ],
    doubles: [1],
  };
}

/** Records a page view; never throws and never delays the response (writeDataPoint returns immediately). */
export function recordVisit(request: Request, sink: VisitSink | undefined, country: unknown): void {
  if (!sink) return;
  try {
    const point = visitPoint(request, country);
    if (point) sink.writeDataPoint(point);
  } catch {
    /* counting must never break the site */
  }
}
