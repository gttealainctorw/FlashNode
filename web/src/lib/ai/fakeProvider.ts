/** Deterministic stand-in for a provider: lets tasks (and the UI in dev mode) run without any network. */
import { abortError } from './errors';
import type { ChatFn, ChatRequest, ChatResult, StopReason } from './types';

export type FakeReply =
  | string
  | object
  | Error
  | ((req: ChatRequest, callIndex: number) => string | object | Error | Promise<string | object | Error>);

export interface FakeProvider {
  readonly send: ChatFn;
  /** Every request received (after redaction), in order. */
  readonly calls: ChatRequest[];
}

export interface FakeOptions {
  readonly stopReason?: StopReason;
  /** Emulate streaming by splitting the text into chunks of this size when `onToken` is given. */
  readonly chunkSize?: number;
  /** When the script runs out: repeat the last reply (default) or throw. */
  readonly onExhausted?: 'repeat-last' | 'throw';
}

export function createFakeProvider(script: readonly FakeReply[], opts: FakeOptions = {}): FakeProvider {
  const calls: ChatRequest[] = [];
  let i = 0;
  const send: ChatFn = async (req) => {
    if (req.signal?.aborted) throw abortError();
    calls.push(req);
    const idx = i++;
    let reply: FakeReply | undefined = script[Math.min(idx, script.length - 1)];
    if (idx >= script.length && opts.onExhausted === 'throw') throw new Error('Fake provider script exhausted');
    if (reply === undefined) throw new Error('Fake provider has an empty script');
    if (typeof reply === 'function') reply = await reply(req, idx);
    if (reply instanceof Error) throw reply;
    const text = typeof reply === 'string' ? reply : JSON.stringify(reply);
    if (req.onToken) {
      const size = opts.chunkSize ?? 16;
      for (let p = 0; p < text.length; p += size) req.onToken(text.slice(p, p + size));
    }
    if (req.signal?.aborted) throw abortError();
    const result: ChatResult = {
      text,
      stopReason: opts.stopReason ?? 'end',
      servedBy: { provider: 'free', model: 'fake', via: 'free' },
      usage: { inputTokens: 1, outputTokens: 1 },
    };
    return result;
  };
  return { send, calls };
}
