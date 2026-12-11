/** `POST /api/ai/relay?target=<encoded https URL>` — see functions/_lib/relay.ts for the contract. */
import { handleRelay } from '../../_lib/relay';

export const onRequest: PagesFunction = (ctx) => handleRelay(ctx.request, { fetch: (input, init) => fetch(input, init) });
