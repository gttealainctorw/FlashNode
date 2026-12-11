/**
 * Core of `POST /api/ai/free` ("Probar sin clave"): chat through Cloudflare Workers AI using the
 * project's own free daily allocation. On the Workers Free plan Cloudflare simply stops serving once
 * the daily allocation is used, so this can never produce a bill; we still keep it tight (per-IP quota,
 * small inputs, small outputs).
 *
 * Request  : { messages: [{role:'system'|'user'|'assistant', content:string}],
 *              image?: {mime:'image/png'|'image/jpeg'|'image/webp'|'image/gif', base64:string},
 *              maxTokens?: number (<= 2048), stream?: boolean }
 * Response : stream=false -> 200 JSON { text, model, usage?, quota:{limit, remaining} }
 *            stream=true  -> 200 text/event-stream, passed through from Workers AI in OpenAI
 *                            chat.completion.chunk format (`data: {...choices[0].delta.content}` ... `data: [DONE]`).
 * Errors   : JSON { error: { code, message } }:
 *            bad_json | bad_request | body_too_large | input_too_large | image_too_large | origin_not_allowed
 *            | method_not_allowed | rate_limited (per-IP daily quota) | quota_exhausted (account allocation used up)
 *            | model_unavailable | ai_error | ai_not_configured
 */
import { isAllowedOrigin } from './allowlist';
import { applyCors, baseHeaders, jsonError, preflight, readLimited } from './http';

export const FREE_TEXT_MODEL = '@cf/zai-org/glm-4.7-flash';
export const FREE_VISION_MODEL = '@cf/qwen/qwen3.8-27b';
export const FREE_DAILY_LIMIT = 40;
export const FREE_MAX_INPUT_BYTES = 64 * 1024;
export const FREE_MAX_IMAGE_BYTES = 1_500_000;
export const FREE_MAX_TOKENS = 2048;
export const FREE_DEFAULT_TOKENS = 1024;
export const FREE_MAX_MESSAGES = 40;

const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
type ImageMime = (typeof IMAGE_MIMES)[number];

/** Minimal shape of the Workers AI binding (`env.AI`). */
export interface AiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

export interface FreeDeps {
  ai: AiBinding | undefined;
  cache?: Pick<Cache, 'match' | 'put'> | undefined;
  now?: () => number;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface Parsed {
  messages: ChatMessage[];
  image?: { mime: ImageMime; base64: string };
  maxTokens: number;
  stream: boolean;
}

const encoder = new TextEncoder();

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

type ParseResult = { ok: true; value: Parsed } | { ok: false; status: number; code: string; message: string };

const fail = (status: number, code: string, message: string): ParseResult => ({ ok: false, status, code, message });

export function parseFreeRequest(raw: unknown): ParseResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return fail(400, 'bad_request', 'The body must be a JSON object.');
  const o = raw as Record<string, unknown>;
  const list = o['messages'];
  if (!Array.isArray(list) || list.length === 0) return fail(400, 'bad_request', '`messages` must be a non-empty array.');
  if (list.length > FREE_MAX_MESSAGES) return fail(400, 'bad_request', 'Too many messages.');
  const messages: ChatMessage[] = [];
  let bytes = 0;
  for (const m of list) {
    if (typeof m !== 'object' || m === null) return fail(400, 'bad_request', 'Invalid message.');
    const { role, content } = m as Record<string, unknown>;
    if ((role !== 'system' && role !== 'user' && role !== 'assistant') || typeof content !== 'string') {
      return fail(400, 'bad_request', 'Each message needs a valid role and a string content.');
    }
    bytes += encoder.encode(content).byteLength;
    messages.push({ role, content });
  }
  if (bytes > FREE_MAX_INPUT_BYTES) return fail(413, 'input_too_large', 'The text is larger than 64 KB.');
  if (messages[messages.length - 1]!.role !== 'user') return fail(400, 'bad_request', 'The last message must come from the user.');

  let image: Parsed['image'];
  if (o['image'] !== undefined && o['image'] !== null) {
    const im = o['image'];
    if (typeof im !== 'object' || Array.isArray(im)) return fail(400, 'bad_request', 'Invalid image.');
    const { mime, base64 } = im as Record<string, unknown>;
    if (typeof mime !== 'string' || !(IMAGE_MIMES as readonly string[]).includes(mime)) return fail(400, 'bad_request', 'Unsupported image type.');
    if (typeof base64 !== 'string' || base64.length === 0) return fail(400, 'bad_request', 'Invalid image data.');
    // Length check first (cheap), then the alphabet.
    if (Math.floor((base64.length * 3) / 4) > FREE_MAX_IMAGE_BYTES) return fail(413, 'image_too_large', 'The image is larger than 1.5 MB.');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return fail(400, 'bad_request', 'The image is not valid base64.');
    image = { mime: mime as ImageMime, base64 };
  }

  let maxTokens = FREE_DEFAULT_TOKENS;
  if (o['maxTokens'] !== undefined) {
    const t = o['maxTokens'];
    if (typeof t !== 'number' || !Number.isInteger(t) || t < 1) return fail(400, 'bad_request', '`maxTokens` must be a positive integer.');
    maxTokens = Math.min(t, FREE_MAX_TOKENS);
  }
  const stream = o['stream'] === true;
  return { ok: true, value: { messages, ...(image ? { image } : {}), maxTokens, stream } };
}

// ---------------------------------------------------------------------------------------------
// Per-IP daily quota (best effort)
// ---------------------------------------------------------------------------------------------

/**
 * Counters live in the Cache API, keyed by SHA-256(ip) + UTC day. LIMITATIONS: the Cache API is per
 * data centre and not transactional, so (a) a user hopping between colos can exceed the number a bit,
 * (b) concurrent requests can under-count, and (c) cache eviction resets a counter. It is a courtesy
 * brake against casual abuse; the hard cap that protects the account is Workers AI's own daily allocation.
 */
export async function consumeQuota(
  cache: FreeDeps['cache'],
  ip: string,
  nowMs: number,
  limit = FREE_DAILY_LIMIT,
): Promise<{ allowed: boolean; remaining: number }> {
  if (!cache) return { allowed: true, remaining: limit };
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`flashnode-free|${day}|${ip}`));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const key = new Request(`https://quota.flashnode.internal/free/${day}/${hex}`);
  let used = 0;
  try {
    const hit = await cache.match(key);
    if (hit) used = Number.parseInt(await hit.text(), 10) || 0;
  } catch {
    return { allowed: true, remaining: limit };
  }
  if (used >= limit) return { allowed: false, remaining: 0 };
  used += 1;
  const nextMidnight = Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), new Date(nowMs).getUTCDate() + 1);
  const ttl = Math.max(60, Math.ceil((nextMidnight - nowMs) / 1000));
  try {
    await cache.put(key, new Response(String(used), { headers: { 'Cache-Control': `public, max-age=${ttl}` } }));
  } catch {
    /* best effort */
  }
  return { allowed: true, remaining: Math.max(0, limit - used) };
}

// ---------------------------------------------------------------------------------------------
// Error mapping
// ---------------------------------------------------------------------------------------------

/** Maps an exception thrown by `env.AI.run` to our error codes. */
export function classifyAiError(err: unknown): { status: number; code: string; message: string } {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  // Cloudflare error 4006: "you have used up your daily free allocation of 10,000 neurons".
  if (/daily free allocation|4006|neurons|quota|exceeded your/i.test(text)) {
    return { status: 429, code: 'quota_exhausted', message: 'The free daily allowance for the shared AI is used up. Try again tomorrow or use your own key.' };
  }
  if (/5007|no such model|model.*(not found|unavailable|deprecated)/i.test(text)) {
    return { status: 503, code: 'model_unavailable', message: 'The free AI model is not available right now.' };
  }
  if (/429|rate.?limit|too many requests|capacity|3040|overloaded/i.test(text)) {
    return { status: 503, code: 'ai_error', message: 'The free AI is busy. Try again in a moment.' };
  }
  return { status: 502, code: 'ai_error', message: 'The free AI could not answer.' };
}

// ---------------------------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------------------------

function isStream(x: unknown): x is ReadableStream<Uint8Array> {
  return typeof x === 'object' && x !== null && typeof (x as ReadableStream).getReader === 'function';
}

function extractText(res: unknown): { text: string; usage?: unknown } {
  if (typeof res === 'string') return { text: res };
  if (typeof res !== 'object' || res === null) return { text: '' };
  const r = res as Record<string, unknown>;
  const choices = r['choices'];
  if (Array.isArray(choices)) {
    const first = choices[0] as { message?: { content?: unknown } } | undefined;
    const c = first?.message?.content;
    if (typeof c === 'string') return { text: c, usage: r['usage'] };
  }
  if (typeof r['response'] === 'string') return { text: r['response'], usage: r['usage'] };
  return { text: '', usage: r['usage'] };
}

export async function handleFree(request: Request, deps: FreeDeps): Promise<Response> {
  const origin = request.headers.get('Origin');

  if (request.method === 'OPTIONS') return preflight(request, 'POST, OPTIONS', 'Content-Type');
  if (request.method !== 'POST') {
    return jsonError(405, 'method_not_allowed', 'Only POST is supported.', { headers: { Allow: 'POST, OPTIONS' } });
  }
  if (!isAllowedOrigin(origin, request.url)) return jsonError(403, 'origin_not_allowed', 'This origin may not use the free AI.');
  const cors = { origin, requestUrl: request.url };

  if (!deps.ai) return jsonError(503, 'ai_not_configured', 'The free AI is not configured on this deployment.', cors);

  const raw = await readLimited(request, FREE_MAX_INPUT_BYTES + 2_200_000);
  if (raw === null) return jsonError(413, 'body_too_large', 'The request is too large.', cors);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return jsonError(400, 'bad_json', 'The body is not valid JSON.', cors);
  }
  const parsed = parseFreeRequest(json);
  if (!parsed.ok) return jsonError(parsed.status, parsed.code, parsed.message, cors);
  const req = parsed.value;

  const ip = request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ?? 'unknown';
  const quota = await consumeQuota(deps.cache, ip, (deps.now ?? Date.now)());
  if (!quota.allowed) {
    return jsonError(429, 'rate_limited', 'You reached the daily limit of the free AI. Try again tomorrow or use your own key.', {
      ...cors,
      extra: { limit: FREE_DAILY_LIMIT },
    });
  }

  const model = req.image ? FREE_VISION_MODEL : FREE_TEXT_MODEL;
  const messages: unknown[] = req.messages.map((m) => ({ ...m }));
  if (req.image) {
    const last = messages.length - 1;
    const text = (messages[last] as ChatMessage).content;
    messages[last] = {
      role: 'user',
      content: [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: `data:${req.image.mime};base64,${req.image.base64}` } },
      ],
    };
  }
  const input: Record<string, unknown> = {
    messages,
    max_completion_tokens: req.maxTokens,
    // Reasoning burns the (shared, small) allowance and slows structured answers: off.
    chat_template_kwargs: { enable_thinking: false },
    ...(req.stream ? { stream: true } : {}),
  };

  let result: unknown;
  try {
    result = await deps.ai.run(model, input);
  } catch (err) {
    const c = classifyAiError(err);
    return jsonError(c.status, c.code, c.message, cors);
  }

  const headers = baseHeaders();
  applyCors(headers, origin, request.url, ['X-Quota-Remaining']);
  headers.set('X-Quota-Remaining', String(quota.remaining));

  if (req.stream && isStream(result)) {
    headers.set('Content-Type', 'text/event-stream; charset=utf-8');
    headers.set('X-Accel-Buffering', 'no');
    return new Response(result, { status: 200, headers });
  }
  const { text, usage } = extractText(result);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify({ text, model, ...(usage !== undefined ? { usage } : {}), quota: { limit: FREE_DAILY_LIMIT, remaining: quota.remaining } }), {
    status: 200,
    headers,
  });
}
