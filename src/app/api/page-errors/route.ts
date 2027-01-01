/**
 * app/api/page-errors/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/page-errors` - writes a script error from a player's browser in
 * the server's log (see `lib/page-errors.ts`). Always answers 204: the page has
 * nothing to do about it.
 */

import { pageErrorLine } from '@/lib/page-errors';
import { clientIpFromHeaders, SlidingWindowLimiter } from '@/lib/rate-limit';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WINDOW_MS = 10 * 60 * 1000;
const perAddress = new SlidingWindowLimiter(20, WINDOW_MS);
/** A broken release can fail for everyone at once: a hundred lines say it. */
const inAll = new SlidingWindowLimiter(100, WINDOW_MS);

export async function POST(request: Request) {
  const done = new Response(null, { status: 204 });
  if (!perAddress.attempt(clientIpFromHeaders(request.headers)).allowed) return done;
  const body = await readBody(request).catch(() => null);
  const line = pageErrorLine(body, request.headers.get('user-agent') ?? '');
  if (line && inAll.attempt('all').allowed) console.error(`[page] ${line}`);
  return done;
}
