/**
 * Runs before every route listed in public/_routes.json (the page and /api/*), never for static assets.
 * Counts page views anonymously (see _lib/visits.ts) and hands the request on unchanged.
 */
import { recordVisit, type VisitSink } from './_lib/visits';

interface Env {
  VISITS?: VisitSink;
}

export const onRequest: PagesFunction<Env> = (ctx) => {
  recordVisit(ctx.request, ctx.env.VISITS, (ctx.request as { cf?: { country?: unknown } }).cf?.country);
  return ctx.next();
};
