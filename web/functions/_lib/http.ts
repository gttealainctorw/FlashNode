/** Small HTTP helpers shared by the API endpoints. */
import { isAllowedOrigin } from './allowlist';

export interface ApiErrorBody {
  readonly error: { readonly code: string; readonly message: string; readonly [extra: string]: unknown };
}

const BASE_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  // Anything we serve must never be rendered or scripted from our origin.
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Referrer-Policy': 'no-referrer',
};

export function baseHeaders(extra?: Record<string, string>): Headers {
  const h = new Headers(BASE_HEADERS);
  if (extra) for (const [k, v] of Object.entries(extra)) h.set(k, v);
  return h;
}

/** Adds the CORS response headers for an allowed origin (and nothing for anyone else). */
export function applyCors(headers: Headers, origin: string | null, requestUrl: string, expose: string[] = []): void {
  headers.append('Vary', 'Origin');
  if (origin && isAllowedOrigin(origin, requestUrl)) {
    headers.set('Access-Control-Allow-Origin', origin);
    if (expose.length) headers.set('Access-Control-Expose-Headers', expose.join(', '));
  }
}

export function jsonError(
  status: number,
  code: string,
  message: string,
  opts: { origin?: string | null; requestUrl?: string; extra?: Record<string, unknown>; headers?: Record<string, string> } = {},
): Response {
  const body: ApiErrorBody = { error: { code, message, ...(opts.extra ?? {}) } };
  const headers = baseHeaders({ 'Content-Type': 'application/json; charset=utf-8', ...(opts.headers ?? {}) });
  if (opts.requestUrl !== undefined) applyCors(headers, opts.origin ?? null, opts.requestUrl);
  return new Response(JSON.stringify(body), { status, headers });
}

export function preflight(request: Request, allowMethods: string, allowHeaders: string): Response {
  const origin = request.headers.get('Origin');
  if (!isAllowedOrigin(origin, request.url)) {
    return jsonError(403, 'origin_not_allowed', 'This origin may not use the API.');
  }
  const headers = baseHeaders();
  applyCors(headers, origin, request.url);
  headers.set('Access-Control-Allow-Methods', allowMethods);
  headers.set('Access-Control-Allow-Headers', allowHeaders);
  headers.set('Access-Control-Max-Age', '86400');
  return new Response(null, { status: 204, headers });
}

/**
 * Wraps a body stream so that it errors (aborting the client download) once more than `max` bytes pass.
 * `onDone` receives the total when the stream finishes.
 */
export function limitStream(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > max) {
          controller.error(new Error('size_limit'));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

/** Reads a request body into memory, refusing anything over `max` bytes. Returns null when too large. */
export async function readLimited(request: Request, max: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}
