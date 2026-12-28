/**
 * app/api/cards/discover/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/cards/discover` - mint any Wikipedia article as a playable card.
 *
 * Body: `{ "title": "…" }` (slugs welcome - underscores normalize to
 * spaces). Stored cards return immediately (`created: false`); misses run
 * the seed's own card pipeline (summary, metrics, stats, artwork
 * precedence, sensitivity flag), persist with `upsert` and warm the battle
 * quiz, so the minted card is instantly playable anywhere.
 *
 * Signed in only: minting writes rows, and one row per unique title ever
 * bounds the abuse surface (repeats converge on the stored card instead of
 * re-fetching). Missing articles 404; existing-but-unplayable pages
 * (disambiguations, stubs) 422 with the reason.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { discoverLimiter } from '@/lib/server/shared-rate-limit';
import { getOrCreateWikiCard } from '@/lib/server/wiki-card-resolver';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to discover cards.', 401);
  }

  let body: { title?: unknown };
  try {
    body = (await readBody(request)) as { title?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  if (typeof body.title !== 'string' || body.title.trim() === '') {
    return fail('title is required.', 400);
  }

  try {
    const result = await getOrCreateWikiCard(
      body.title,
      async () => (await discoverLimiter.attempt(userId)).allowed,
    );
    switch (result.kind) {
      case 'limited':
        return fail('Too many new cards at once. Try again later.', 429);
      case 'bad_title':
        return fail('That title cannot become a card.', 400);
      case 'not_found':
        return fail(`No Wikipedia article found for "${result.title}".`, 404, {
          title: result.title,
        });
      case 'ineligible':
        return fail(`"${result.title}" cannot become a card (${result.reason}).`, 422, {
          code: 'INELIGIBLE_ARTICLE',
          reason: result.reason,
        });
      case 'ok':
        return NextResponse.json(
          { card: result.card, created: result.created },
          { status: result.created ? 201 : 200 },
        );
    }
  } catch (error) {
    console.error('[cards/discover] failed:', error);
    return fail('Could not open that card. Wikipedia may be slow: try again in a moment.', 500);
  }
}
