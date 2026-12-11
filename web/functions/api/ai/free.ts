/** `POST /api/ai/free` — see functions/_lib/free.ts for the contract. */
import { handleFree } from '../../_lib/free';

interface Env {
  AI?: Ai;
}

export const onRequest: PagesFunction<Env> = (ctx) =>
  handleFree(ctx.request, {
    ai: ctx.env.AI as unknown as { run(model: string, input: Record<string, unknown>): Promise<unknown> } | undefined,
    cache: (caches as unknown as { default: Cache }).default,
  });
