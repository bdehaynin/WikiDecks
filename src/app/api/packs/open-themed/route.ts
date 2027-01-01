/**
 * app/api/packs/open-themed/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/open-themed` - open one of this week's themed boosters.
 *
 * Body: `{ "theme": "<slug>" }`, with an optional Turnstile token after a
 * burst step-up, and the price the shop showed. The theme must be one of the
 * weekly packs on sale (`lib/packs/rotation`); any other answers
 * `THEME_NOT_ON_SALE`. The opening itself is `openRotatingPack`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getRotatingPackOnSale, rotatingPacksOnSale } from '@/lib/packs/rotation';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { readBody } from '@/lib/server/read-body';
import { timedRoute } from '@/lib/server/request-timing';
import { openRotatingPack } from '@/lib/server/rotating-pack-opening';

export const runtime = 'nodejs';
/** Never cache: this endpoint moves coins. */
export const dynamic = 'force-dynamic';

interface ThemedBody {
  theme?: unknown;
  turnstileToken?: unknown;
  /** Price the shop showed; a pack whose price changed since is refused. */
  expectedCost?: unknown;
}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export const POST = timedRoute('pack.open-themed', async (request, timer) => {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to open a themed pack.', 401);
  }

  let body: ThemedBody;
  try {
    body = (await readBody(request)) as ThemedBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const theme = getRotatingPackOnSale(typeof body.theme === 'string' ? body.theme : '');
  if (!theme) {
    return fail('That theme has left the shop. Refresh the page to see the packs on sale.', 400, {
      code: 'THEME_NOT_ON_SALE',
      available: rotatingPacksOnSale().map((pack) => pack.slug),
    });
  }

  const guard = await guardPackAction({
    userId,
    token: typeof body.turnstileToken === 'string' ? body.turnstileToken : null,
    ip: clientIpFromHeaders(request.headers),
  });
  if (!guard.allowed) return fail(guard.message, guard.status, { code: guard.code });
  timer.mark('guard');

  try {
    return await openRotatingPack(
      userId,
      theme,
      typeof body.expectedCost === 'number' ? body.expectedCost : null,
    );
  } catch (error) {
    console.error('[packs/open-themed] failed:', error);
    return fail('Could not open the themed pack.', 500);
  }
});
