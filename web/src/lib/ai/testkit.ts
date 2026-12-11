/** Test helpers (fake fetch, SSE bodies). Not imported by production code. */

export interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal?: AbortSignal | null;
}

export type Handler = (req: RecordedRequest, index: number) => Response | Promise<Response>;

export function fakeFetch(handlers: Handler | readonly Handler[]): { fetch: typeof fetch; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const list = Array.isArray(handlers) ? (handlers as readonly Handler[]) : [handlers as Handler];
  const f = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    h.forEach((v, k) => (headers[k.toLowerCase()] = v));
    const body = typeof init?.body === 'string' ? init.body : input instanceof Request ? await input.clone().text() : '';
    const req: RecordedRequest = { url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, method: init?.method ?? (input instanceof Request ? input.method : 'GET'), headers, body, signal: init?.signal };
    const idx = requests.length;
    requests.push(req);
    const handler = list[Math.min(idx, list.length - 1)]!;
    return handler(req, idx);
  }) as typeof fetch;
  return { fetch: f, requests };
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

/** SSE response whose byte chunks are exactly `chunks` (so tests can split lines/UTF-8 anywhere). */
export function sse(chunks: readonly (string | Uint8Array)[], status = 200): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(typeof c === 'string' ? enc.encode(c) : c);
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } });
}

/** `data: {...}\n\n` OpenAI-style delta events. */
export function openAiStreamEvents(parts: readonly string[], finish = 'stop'): string {
  const ev = parts.map((p) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: p } }] })}\n\n`);
  ev.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 5, completion_tokens: 7 } })}\n\n`);
  ev.push('data: [DONE]\n\n');
  return ev.join('');
}

export const openAiReply = (content: string, finish = 'stop'): Response =>
  json({ model: 'm', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }], usage: { prompt_tokens: 3, completion_tokens: 4 } });

/** Anthropic Messages streaming events for a text answer. */
export function anthropicStream(text: string, opts: { model?: string; stopReason?: string; iterations?: unknown[]; extraBlocks?: unknown[] } = {}): string {
  const model = opts.model ?? 'claude-opus-5-5';
  const ev = (type: string, data: unknown): string => `event: ${type}\ndata: ${JSON.stringify({ type, ...(data as object) })}\n\n`;
  const out = [
    ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 11, output_tokens: 1, ...(opts.iterations ? { iterations: opts.iterations } : {}) } } }),
    ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
  ];
  const mid = Math.ceil(text.length / 2);
  for (const piece of [text.slice(0, mid), text.slice(mid)]) if (piece) out.push(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: piece } }));
  out.push(ev('content_block_stop', { index: 0 }));
  out.push(ev('message_delta', { delta: { stop_reason: opts.stopReason ?? 'end_turn', stop_sequence: null, ...(opts.stopReason === 'refusal' ? { stop_details: { type: 'refusal', category: 'cyber', explanation: null } } : {}) }, usage: { output_tokens: 9, ...(opts.iterations ? { iterations: opts.iterations } : {}) } }));
  out.push(ev('message_stop', {}));
  return out.join('');
}
