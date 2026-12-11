import { describe, expect, it } from 'vitest';
import { bindChat, chat, describeDestination, listModels, testConnection } from './client';
import { AuthError, NetworkError, ProviderError, QuotaError, RateLimitError, RefusalError, UnsupportedError } from './errors';
import { S } from './schema';
import { anthropicStream, fakeFetch, json, openAiReply, openAiStreamEvents, sse } from './testkit';

const messages = [{ role: 'user' as const, content: 'hola' }];
const SCHEMA = S.obj({ ok: S.bool(), n: S.int() });

describe('OpenAI-compatible adapter', () => {
  it('sends a Bearer request to {base}/chat/completions and parses the answer', async () => {
    const { fetch, requests } = fakeFetch(() => openAiReply('hello', 'stop'));
    const r = await chat({ provider: 'groq', apiKey: 'gsk_test_key', system: 'sys', messages, maxTokens: 50 }, { fetch });
    expect(r).toMatchObject({ text: 'hello', stopReason: 'end', servedBy: { provider: 'groq', via: 'direct' }, usage: { inputTokens: 3, outputTokens: 4 } });
    const req = requests[0]!;
    expect(req.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(req.headers.authorization).toBe('Bearer gsk_test_key');
    const body = JSON.parse(req.body);
    expect(body).toMatchObject({ model: 'llama-3.3-70b-versatile', stream: false, max_tokens: 50 });
    expect(body.messages).toEqual([{ role: 'system', content: 'sys' }, { role: 'user', content: 'hola' }]);
  });

  it('streams tokens even when SSE chunks split lines, UTF-8 and the [DONE] marker', async () => {
    const text = openAiStreamEvents(['Ho', 'la ñandú', ' 🔐', '!']);
    const bytes = new TextEncoder().encode(': keep-alive\n\n' + text);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += 7) chunks.push(bytes.slice(i, i + 7));
    const { fetch, requests } = fakeFetch(() => sse(chunks));
    const tokens: string[] = [];
    const r = await chat({ provider: 'cerebras', apiKey: 'k', messages, onToken: (t) => tokens.push(t) }, { fetch });
    expect(r.text).toBe('Hola ñandú 🔐!');
    expect(tokens.join('')).toBe('Hola ñandú 🔐!');
    expect(r.usage).toEqual({ inputTokens: 5, outputTokens: 7 });
    expect(JSON.parse(requests[0]!.body).stream).toBe(true);
    expect(requests[0]!.headers.accept).toBe('text/event-stream');
  });

  it('does not forward <think> reasoning to onToken or text', async () => {
    const { fetch } = fakeFetch(() => sse([openAiStreamEvents(['<think>secret ', 'reasoning</think>', 'answer'])]));
    const tokens: string[] = [];
    const r = await chat({ provider: 'siliconflow', apiKey: 'k', messages, onToken: (t) => tokens.push(t) }, { fetch });
    expect(r.text).toBe('answer');
    expect(tokens.join('')).toBe('answer');
  });

  it('surfaces error events inside a stream with the right class', async () => {
    const quota = fakeFetch(() => sse([`data: ${JSON.stringify({ error: { message: 'Insufficient balance', code: 'insufficient_quota' } })}\n\n`]));
    await expect(chat({ provider: 'deepseek', apiKey: 'k', messages, onToken: () => undefined }, { fetch: quota.fetch })).rejects.toBeInstanceOf(QuotaError);
    const rate = fakeFetch(() => sse([`event: error\ndata: ${JSON.stringify({ message: 'rate limit reached' })}\n\n`]));
    await expect(chat({ provider: 'deepseek', apiKey: 'k', messages, onToken: () => undefined }, { fetch: rate.fetch })).rejects.toBeInstanceOf(RateLimitError);
  });

  it('uses response_format json_object and returns parsed json; the schema goes into the system prompt', async () => {
    const { fetch, requests } = fakeFetch(() => openAiReply('Here:\n```json\n{"ok":true,"n":2}\n```'));
    const r = await chat({ provider: 'mistral', apiKey: 'k', messages, system: 'base', schema: SCHEMA }, { fetch });
    expect(r.json).toEqual({ ok: true, n: 2 });
    const body = JSON.parse(requests[0]!.body);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.messages[0].content).toContain('base');
    expect(body.messages[0].content).toContain('JSON');
  });

  it('retries once without response_format when the provider rejects it', async () => {
    const { fetch, requests } = fakeFetch([
      () => json({ error: { message: "'response_format' is not supported with this model" } }, 400),
      () => openAiReply('{"ok":false,"n":1}'),
    ]);
    const r = await chat({ provider: 'openrouter', apiKey: 'k', messages, schema: SCHEMA }, { fetch });
    expect(r.json).toEqual({ ok: false, n: 1 });
    expect(requests).toHaveLength(2);
    expect(JSON.parse(requests[0]!.body).response_format).toBeDefined();
    expect(JSON.parse(requests[1]!.body).response_format).toBeUndefined();
  });

  it('extracts JSON from free text when the provider has no JSON mode (free endpoint)', async () => {
    const { fetch } = fakeFetch(() => json({ response: 'ok -> {"ok":true,"n":9} bye' }));
    const r = await chat({ provider: 'free', messages, schema: SCHEMA }, { fetch });
    expect(r.json).toEqual({ ok: true, n: 9 });
  });

  it('attaches the image to the last user message as a data URL and picks the vision model', async () => {
    const { fetch, requests } = fakeFetch(() => openAiReply('x'));
    await chat({ provider: 'zai', apiKey: 'a.b', messages, image: { mime: 'image/png', base64: 'AAAA' } }, { fetch, relayUrl: '/api/ai/relay' });
    const body = JSON.parse(requests[0]!.body);
    expect(body.model).toBe('glm-4.6v-flash');
    expect(body.messages[0].content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } });
  });

  it('refuses images on providers without vision, and a missing key', async () => {
    const { fetch } = fakeFetch(() => openAiReply('x'));
    await expect(chat({ provider: 'groq', apiKey: 'k', messages, image: { mime: 'image/png', base64: 'AA' } }, { fetch })).rejects.toBeInstanceOf(UnsupportedError);
    await expect(chat({ provider: 'groq', messages }, { fetch })).rejects.toBeInstanceOf(AuthError);
  });

  it('maps HTTP failures to typed errors and never leaks the key in messages', async () => {
    const key = 'gsk_THE_REAL_KEY_VALUE_123456';
    const mk = (status: number, body: unknown, headers: Record<string, string> = {}) => fakeFetch(() => json(body, status, headers));
    const run = (f: ReturnType<typeof mk>) => chat({ provider: 'groq', apiKey: key, messages }, { fetch: f.fetch });

    await expect(run(mk(401, { error: { message: `Invalid API key ${key}` } }))).rejects.toSatisfy((e: unknown) => e instanceof AuthError && !e.message.includes(key));
    await expect(run(mk(402, { error: { message: 'payment required' } }))).rejects.toBeInstanceOf(QuotaError);
    await expect(run(mk(429, { error: { message: 'You exceeded your current quota, check billing' } }))).rejects.toBeInstanceOf(QuotaError);
    const rl = await run(mk(429, { error: { message: 'slow down' } }, { 'retry-after': '12' })).catch((e: unknown) => e);
    expect(rl).toBeInstanceOf(RateLimitError);
    expect((rl as RateLimitError).retryAfterSec).toBe(12);
    await expect(run(mk(503, { error: { message: 'overloaded' } }))).rejects.toBeInstanceOf(NetworkError);
    await expect(run(mk(404, { error: { message: 'model not found' } }))).rejects.toBeInstanceOf(ProviderError);
  });

  it('maps a thrown fetch (offline / CORS) to NetworkError without the key', async () => {
    const key = 'gsk_SECRETSECRETSECRET1';
    const f = (() => Promise.reject(new TypeError(`Failed to fetch ${key}`))) as unknown as typeof fetch;
    const e = await chat({ provider: 'groq', apiKey: key, messages }, { fetch: f }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NetworkError);
    expect((e as Error).message).not.toContain(key);
  });

  it('honours AbortSignal (before and during the request)', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(chat({ provider: 'groq', apiKey: 'k', messages, signal: ac.signal }, { fetch: fakeFetch(() => openAiReply('x')).fetch })).rejects.toMatchObject({ name: 'AbortError' });

    const ac2 = new AbortController();
    const slow = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })) as unknown as typeof fetch;
    const p = chat({ provider: 'groq', apiKey: 'k', messages, signal: ac2.signal }, { fetch: slow });
    ac2.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('turns a content_filter finish into RefusalError', async () => {
    const { fetch } = fakeFetch(() => openAiReply('', 'content_filter'));
    await expect(chat({ provider: 'groq', apiKey: 'k', messages }, { fetch })).rejects.toBeInstanceOf(RefusalError);
  });
});

describe('relay mode (Z.ai has no CORS)', () => {
  it('posts the same request to /api/ai/relay?target=<encoded upstream url> with the same headers', async () => {
    const { fetch, requests } = fakeFetch(() => openAiReply('via relay'));
    const r = await chat({ provider: 'zai', apiKey: 'id.secret', messages }, { fetch });
    expect(r.servedBy).toMatchObject({ provider: 'zai', via: 'relay' });
    const req = requests[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe(`/api/ai/relay?target=${encodeURIComponent('https://api.z.ai/api/paas/v4/chat/completions')}`);
    expect(req.headers.authorization).toBe('Bearer id.secret');
    expect(req.headers['content-type']).toBe('application/json');
    expect(JSON.parse(req.body).model).toBe('glm-4.7-flash');
  });

  it('describeDestination tells the UI the relay is involved', () => {
    expect(describeDestination('zai')).toMatchObject({ host: 'api.z.ai', viaRelay: true });
    expect(describeDestination('groq')).toMatchObject({ host: 'api.groq.com', viaRelay: false });
    expect(describeDestination('free').viaRelay).toBe(false);
    expect(describeDestination('anthropic').url).toBe('https://api.anthropic.com/v1/messages');
  });

  it('listModels returns [] for relayed providers (the relay is POST-only) and reads GET /models otherwise', async () => {
    expect(await listModels('zai', 'k')).toEqual([]);
    const { fetch, requests } = fakeFetch(() => json({ data: [{ id: 'a' }, { id: 'models/b' }] }));
    expect(await listModels('openrouter', 'k', {}, { fetch })).toEqual(['a', 'b']);
    expect(requests[0]!.method).toBe('GET');
    expect(requests[0]!.url).toBe('https://openrouter.ai/api/v1/models');
  });
});

describe('local providers (Ollama / LM Studio)', () => {
  it('needs no key, goes to localhost and allows only localhost overrides', async () => {
    const { fetch, requests } = fakeFetch(() => openAiReply('local'));
    const r = await chat({ provider: 'ollama', model: 'llama3', messages }, { fetch });
    expect(r.servedBy.via).toBe('local');
    expect(requests[0]!.url).toBe('http://localhost:11434/v1/chat/completions');
    expect(requests[0]!.headers.authorization).toBeUndefined();

    await chat({ provider: 'lmstudio', messages, baseUrl: 'http://127.0.0.1:5555/v1/' }, { fetch });
    expect(requests[1]!.url).toBe('http://127.0.0.1:5555/v1/chat/completions');

    await expect(chat({ provider: 'ollama', messages, baseUrl: 'https://evil.example.com/v1' }, { fetch })).rejects.toBeInstanceOf(UnsupportedError);
    await expect(chat({ provider: 'groq', apiKey: 'k', messages, baseUrl: 'http://localhost:1/v1' }, { fetch })).rejects.toBeInstanceOf(UnsupportedError);
    expect(requests).toHaveLength(2);
  });
});

describe('free endpoint adapter (/api/ai/free)', () => {
  it('sends the documented contract and parses JSON {response}', async () => {
    const { fetch, requests } = fakeFetch(() => json({ response: 'hi there' }));
    const r = await chat({ provider: 'free', system: 'sys', messages, maxTokens: 300 }, { fetch });
    expect(r).toMatchObject({ text: 'hi there', servedBy: { provider: 'free', via: 'free', model: '@cf/zai-org/glm-4.7-flash' } });
    expect(requests[0]!.url).toBe('/api/ai/free');
    expect(requests[0]!.headers.authorization).toBeUndefined();
    expect(JSON.parse(requests[0]!.body)).toEqual({ messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hola' }], stream: false, maxTokens: 300 });
  });

  it('streams `data: {"response":...}` chunks and ignores [DONE] and keep-alives', async () => {
    const body = ': ping\n\n' + ['Ho', 'la'].map((p) => `data: ${JSON.stringify({ response: p })}\n\n`).join('') + 'data: [DONE]\n\n';
    const { fetch, requests } = fakeFetch(() => sse([body.slice(0, 20), body.slice(20)]));
    const tokens: string[] = [];
    const r = await chat({ provider: 'free', messages, onToken: (t) => tokens.push(t) }, { fetch });
    expect(r.text).toBe('Hola');
    expect(tokens.join('')).toBe('Hola');
    expect(JSON.parse(requests[0]!.body).stream).toBe(true);
  });

  it('sends the image and uses the vision model', async () => {
    const { fetch, requests } = fakeFetch(() => json({ response: 'x' }));
    const r = await chat({ provider: 'free', messages, image: { mime: 'image/jpeg', base64: 'QUJD' } }, { fetch });
    expect(JSON.parse(requests[0]!.body).image).toEqual({ mime: 'image/jpeg', base64: 'QUJD' });
    expect(r.servedBy.model).toBe('@cf/qwen/qwen3.8-27b');
  });

  it('maps quota_exhausted, rate_limited and server errors', async () => {
    const run = (status: number, error: unknown, headers: Record<string, string> = {}) => chat({ provider: 'free', messages }, { fetch: fakeFetch(() => json({ error }, status, headers)).fetch });
    await expect(run(429, { code: 'quota_exhausted', message: 'Daily free quota used up' })).rejects.toBeInstanceOf(QuotaError);
    const rl = await run(429, { code: 'rate_limited', message: 'slow' }, { 'retry-after': '30' }).catch((e: unknown) => e);
    expect(rl).toBeInstanceOf(RateLimitError);
    expect((rl as RateLimitError).retryAfterSec).toBe(30);
    await expect(run(500, { code: 'upstream', message: 'boom' })).rejects.toBeInstanceOf(NetworkError);
    await expect(run(400, { code: 'bad_request', message: 'nope' })).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('Anthropic adapter (official SDK)', () => {
  it('follows the claude-api skill: beta fallbacks, adaptive thinking untouched, effort, structured outputs, no forced tool_choice', async () => {
    const { fetch, requests } = fakeFetch(() => sse([anthropicStream('{"ok":true,"n":4}')]));
    const tokens: string[] = [];
    const r = await chat({ provider: 'anthropic', apiKey: 'sk-ant-test-key', system: 'sys', messages, schema: SCHEMA, effort: 'high', onToken: (t) => tokens.push(t) }, { fetch });
    expect(r).toMatchObject({ text: '{"ok":true,"n":4}', json: { ok: true, n: 4 }, stopReason: 'end', servedBy: { provider: 'anthropic', model: 'claude-opus-5-5', via: 'direct' } });
    expect(tokens.join('')).toBe('{"ok":true,"n":4}');
    expect(r.usage).toMatchObject({ inputTokens: 11 });

    const req = requests[0]!;
    expect(req.url).toContain('https://api.anthropic.com/v1/messages');
    expect(req.headers.authorization ?? req.headers['x-api-key']).toContain('sk-ant-test-key'); // SDK 1.20 sends the key as Bearer
    expect(req.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    expect(req.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    const body = JSON.parse(req.body);
    expect(body.model).toBe('claude-opus-5-5');
    expect(body.stream).toBe(true);
    expect(body.fallbacks).toBe('default');
    expect(body.output_config.effort).toBe('high');
    expect(body.output_config.format.type).toBe('json_schema');
    expect(body.output_config.format.schema.additionalProperties).toBe(false);
    // thinking is always adaptive on Opus 5.5: never send it, never a budget, never a forced tool_choice
    expect(body).not.toHaveProperty('thinking');
    expect(body).not.toHaveProperty('tool_choice');
    expect(req.body).not.toContain('budget_tokens');
    expect(body.system).toBe('sys');
    expect(body.messages).toEqual([{ role: 'user', content: 'hola' }]);
  });

  it('sets effort explicitly to medium by default and does not send fallbacks to Haiku', async () => {
    const opus = fakeFetch(() => sse([anthropicStream('ok')]));
    await chat({ provider: 'anthropic', apiKey: 'k', messages }, { fetch: opus.fetch });
    expect(JSON.parse(opus.requests[0]!.body).output_config.effort).toBe('medium');

    const haiku = fakeFetch(() => sse([anthropicStream('ok', { model: 'claude-haiku-5-5' })]));
    await chat({ provider: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'k', messages }, { fetch: haiku.fetch });
    const body = JSON.parse(haiku.requests[0]!.body);
    expect(body).not.toHaveProperty('fallbacks');
    expect(haiku.requests[0]!.headers['anthropic-beta'] ?? '').not.toContain('server-side-fallback');
    expect(body).not.toHaveProperty('thinking');
  });

  it('reports a server-side fallback in servedBy', async () => {
    const { fetch } = fakeFetch(() => sse([anthropicStream('done', { model: 'claude-opus-4-8', iterations: [{ type: 'message', input_tokens: 1, output_tokens: 1 }, { type: 'fallback_message', input_tokens: 1, output_tokens: 1 }] })]));
    const r = await chat({ provider: 'anthropic', apiKey: 'k', messages }, { fetch });
    expect(r.servedBy).toMatchObject({ model: 'claude-opus-4-8', fallback: true });
  });

  it('turns stop_reason "refusal" into RefusalError with its category', async () => {
    const { fetch } = fakeFetch(() => sse([anthropicStream('', { stopReason: 'refusal' })]));
    const e = await chat({ provider: 'anthropic', apiKey: 'k', messages }, { fetch }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(RefusalError);
    expect((e as RefusalError).category).toBe('cyber');
  });

  it('attaches images as base64 blocks and rejects unsupported types', async () => {
    const { fetch, requests } = fakeFetch(() => sse([anthropicStream('seen')]));
    await chat({ provider: 'anthropic', apiKey: 'k', messages, image: { mime: 'image/webp', base64: 'AAAA' } }, { fetch });
    expect(JSON.parse(requests[0]!.body).messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/webp', data: 'AAAA' } });
    await expect(chat({ provider: 'anthropic', apiKey: 'k', messages, image: { mime: 'image/bmp', base64: 'AA' } }, { fetch })).rejects.toBeInstanceOf(UnsupportedError);
  });

  it('maps API errors to typed errors', async () => {
    const run = (status: number, message: string, headers: Record<string, string> = {}) =>
      chat({ provider: 'anthropic', apiKey: 'k', messages }, { fetch: fakeFetch(() => json({ type: 'error', error: { type: 'x', message } }, status, headers)).fetch });
    await expect(run(401, 'invalid x-api-key')).rejects.toBeInstanceOf(AuthError);
    await expect(run(400, 'Your credit balance is too low to access the Anthropic API')).rejects.toBeInstanceOf(QuotaError);
    const rl = await run(429, 'rate_limit', { 'retry-after': '5' }).catch((e: unknown) => e);
    expect(rl).toBeInstanceOf(RateLimitError);
    expect((rl as RateLimitError).retryAfterSec).toBe(5);
  }, 20000);
});

describe('testConnection and bindChat', () => {
  it('returns ok with latency and who served it', async () => {
    const { fetch } = fakeFetch(() => openAiReply('ok'));
    const r = await testConnection('groq', 'k', {}, { fetch });
    expect(r).toMatchObject({ ok: true, model: 'm', via: 'direct' });
  });
  it('classifies failures instead of throwing', async () => {
    const { fetch } = fakeFetch(() => json({ error: { message: 'bad key' } }, 401));
    expect(await testConnection('groq', 'k', {}, { fetch })).toMatchObject({ ok: false, kind: 'auth' });
    expect(await testConnection('groq', undefined, {}, { fetch })).toMatchObject({ ok: false, kind: 'auth' });
    const off = (() => Promise.reject(new TypeError('x'))) as unknown as typeof fetch;
    expect(await testConnection('groq', 'k', {}, { fetch: off })).toMatchObject({ ok: false, kind: 'network' });
  });
  it('pings Anthropic through the models list (no tokens spent)', async () => {
    const { fetch, requests } = fakeFetch(() => json({ data: [], has_more: false, first_id: null, last_id: null }));
    const r = await testConnection('anthropic', 'sk-ant-k', {}, { fetch });
    expect(r.ok).toBe(true);
    expect(requests[0]!.url).toContain('/v1/models');
  });
  it('bindChat hides provider/model/key from the caller', async () => {
    const { fetch, requests } = fakeFetch(() => openAiReply('bound'));
    const send = bindChat({ provider: 'groq', model: 'openai/gpt-oss-20b', apiKey: 'kk' }, { fetch });
    expect((await send({ messages })).text).toBe('bound');
    expect(JSON.parse(requests[0]!.body).model).toBe('openai/gpt-oss-20b');
    expect(requests[0]!.headers.authorization).toBe('Bearer kk');
  });
});
