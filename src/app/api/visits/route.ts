/**
 * app/api/visits/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/visits` - counts one visit, or one pack opened without an account,
 * for a source. Body: `{ "kind": "visit", "source": "reddit" }`.
 *
 * Adds one to a daily total and keeps nothing about the visitor: the address
 * they connect from is only held in memory to stop one person counting twice
 * by the hundred.
 */

import { countVisit } from '@/lib/server/visits';
import { readBody } from '@/lib/server/read-body';
import { clientIpFromHeaders, SlidingWindowLimiter } from '@/lib/rate-limit';
import { validSource } from '@/lib/visit-source';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Roomy: a whole school or mobile network can arrive from one address. */
const limiter = new SlidingWindowLimiter(200, 10 * 60 * 1000);
/** Programs that say they are one. Most of them never run the page anyway. */
const ROBOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit/i;

const done = () => new Response(null, { status: 204 });

export async function POST(request: Request) {
  const body: { kind?: unknown; source?: unknown } | null = await readBody(request).catch(
    () => null,
  );
  const source = validSource(body?.source);
  const kind = body?.kind;
  if (!source || (kind !== 'visit' && kind !== 'first_pack')) {
    return Response.json({ error: 'Unknown visit.' }, { status: 400 });
  }
  // A refused count is not an error: the visitor has nothing to do about it.
  if (ROBOT.test(request.headers.get('user-agent') ?? '')) return done();
  if (!limiter.attempt(clientIpFromHeaders(request.headers)).allowed) return done();
  try {
    await countVisit(kind, source);
  } catch (error) {
    console.error('[visits] failed:', error instanceof Error ? error.message : error);
  }
  return done();
}
