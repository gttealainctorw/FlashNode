/** `GET /api/proxy?url=<encoded>` — see functions/_lib/proxy.ts for the contract. */
import { handleProxy } from '../_lib/proxy';

export const onRequest: PagesFunction = (ctx) =>
  handleProxy(ctx.request, {
    fetch: (input, init) => fetch(input, init),
    cache: (caches as unknown as { default: Cache }).default,
    waitUntil: (p) => ctx.waitUntil(p),
  });
