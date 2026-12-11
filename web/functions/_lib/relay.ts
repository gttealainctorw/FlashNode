/**
 * Core of `POST /api/ai/relay?target=<encoded https URL>`: forwards an OpenAI-style request to an
 * allow-listed AI provider whose own CORS policy blocks browsers (currently api.z.ai).
 *
 * The user's API key travels in the Authorization header. It is forwarded and forgotten:
 * never stored, never logged, never echoed. Request/response bodies are not logged either.
 */
import { checkRelayTarget, isAllowedOrigin, RELAY_RULES, type RelayRule } from './allowlist';
import { applyCors, baseHeaders, jsonError, preflight, readLimited } from './http';

export const RELAY_MAX_BODY = 1024 * 1024;

export interface RelayDeps {
  fetch: typeof fetch;
  rules?: readonly RelayRule[];
}

/** The only request headers that reach the provider. */
const FORWARDED_REQUEST_HEADERS = ['Authorization', 'Content-Type', 'Accept'] as const;

const SAFE_RESPONSE_TYPES = /^(application\/json|text\/event-stream)(;|$)/i;

export async function handleRelay(request: Request, deps: RelayDeps): Promise<Response> {
  const origin = request.headers.get('Origin');

  if (request.method === 'OPTIONS') return preflight(request, 'POST, OPTIONS', 'Authorization, Content-Type, Accept');
  if (request.method !== 'POST') {
    return jsonError(405, 'method_not_allowed', 'Only POST is supported.', { headers: { Allow: 'POST, OPTIONS' } });
  }
  // Unlike the download proxy, the relay carries credentials: a matching Origin header is mandatory.
  if (!isAllowedOrigin(origin, request.url)) return jsonError(403, 'origin_not_allowed', 'This origin may not use the relay.');
  const cors = { origin, requestUrl: request.url };

  const targets = new URL(request.url).searchParams.getAll('target');
  if (targets.length !== 1 || !targets[0]) return jsonError(400, 'missing_target', 'Pass exactly one ?target= parameter.', cors);
  const checked = checkRelayTarget(targets[0], deps.rules ?? RELAY_RULES);
  if (!checked.ok) {
    return jsonError(403, 'target_not_allowed', 'That AI endpoint is not on the relay allow-list.', { ...cors, extra: { reason: checked.reason } });
  }

  const body = await readLimited(request, RELAY_MAX_BODY);
  if (body === null) return jsonError(413, 'body_too_large', 'The request is larger than 1 MB.', { ...cors, extra: { max: RELAY_MAX_BODY } });

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const v = request.headers.get(name);
    if (v !== null) headers.set(name, v);
  }

  let upstream: Response;
  try {
    upstream = await deps.fetch(checked.url.toString(), { method: 'POST', headers, body, redirect: 'manual' });
  } catch {
    return jsonError(502, 'upstream_unreachable', 'The AI provider could not be reached.', cors);
  }
  if (upstream.status >= 300 && upstream.status < 400) {
    await upstream.body?.cancel().catch(() => undefined);
    return jsonError(502, 'upstream_redirect', 'The AI provider redirected the request; that is not followed.', cors);
  }

  const out = baseHeaders();
  const type = upstream.headers.get('Content-Type') ?? '';
  out.set('Content-Type', SAFE_RESPONSE_TYPES.test(type) ? type : 'application/octet-stream');
  const retryAfter = upstream.headers.get('Retry-After');
  if (retryAfter !== null && /^\d{1,6}$/.test(retryAfter)) out.set('Retry-After', retryAfter);
  out.set('X-Accel-Buffering', 'no');
  applyCors(out, origin, request.url, ['Retry-After']);
  // Stream straight through (SSE). Status is passed on so 401/429 reach the app unchanged.
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
