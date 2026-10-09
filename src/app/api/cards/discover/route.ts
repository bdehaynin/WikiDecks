/**
 * app/api/cards/discover/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/cards/discover?q=…` — live Wikipedia title suggestions.
 *
 * Read-only proxy over opensearch for the catalogue's "thin results" row:
 * nothing is written (minting is the explicit POST below). Public like the
 * catalogue, rate-limited per IP so one client cannot turn this box into
 * an upstream hammer. Upstream failures degrade to an empty suggestion
 * list — the local results stand alone.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { clientIpFromHeaders, discoverMintLimiter, discoverSuggestLimiter } from '@/lib/rate-limit';
import { getOrCreateWikiCard } from '@/lib/server/wiki-card-resolver';
import { normalizeTitle } from '@/lib/wikipedia';
import { parseDiscoverQuery, searchWikipediaTitles } from '@/lib/wiki-resolve';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const query = parseDiscoverQuery(new URL(request.url).searchParams.get('q'));
  if (!query) {
    return NextResponse.json(
      { error: 'A search of at least 2 characters is required.' },
      { status: 400 },
    );
  }

  const verdict = discoverSuggestLimiter.attempt(
    `discover:${clientIpFromHeaders(request.headers)}`,
  );
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: 'Too many lookups — try again shortly.', suggestions: [] },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfterSeconds) } },
    );
  }

  try {
    const suggestions = await searchWikipediaTitles(query);
    return NextResponse.json({ query, suggestions });
  } catch (error) {
    console.error('[cards/discover] suggestion lookup failed:', error);
    return NextResponse.json({ query, suggestions: [] });
  }
}

/**
 * `POST /api/cards/discover` — mint one Wikipedia topic as a playable
 * card (or return the stored row when it already exists).
 *
 * Body: `{ "title": "…" }`. Signed in only, 10 mints per hour per
 * account: every call can write to the database, so minting stays an
 * explicit, throttled action — packs and searches never auto-create.
 * Unknown articles 404; existing-but-uncardable ones (disambiguations,
 * stubs) 422 with the reason.
 */
export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to discover cards.' },
      { status: 401 },
    );
  }

  let body: { title?: unknown };
  try {
    body = (await request.json()) as { title?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  if (typeof body.title !== 'string' || normalizeTitle(body.title) === '') {
    return NextResponse.json({ error: 'A Wikipedia title is required.' }, { status: 400 });
  }

  const verdict = discoverMintLimiter.attempt(`discover-mint:${userId}`);
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: 'Too many discoveries — try again later.' },
      { status: 429, headers: { 'Retry-After': String(verdict.retryAfterSeconds) } },
    );
  }

  try {
    const result = await getOrCreateWikiCard(body.title);
    switch (result.kind) {
      case 'cached':
        return NextResponse.json({ card: result.card, fresh: false }, { status: 200 });
      case 'created':
        return NextResponse.json({ card: result.card, fresh: true }, { status: 201 });
      case 'invalid_title':
        return NextResponse.json({ error: 'A Wikipedia title is required.' }, { status: 400 });
      case 'not_found':
        return NextResponse.json(
          { error: `No Wikipedia article found for "${result.title}".` },
          { status: 404 },
        );
      case 'ineligible':
        return NextResponse.json(
          { error: `"${result.title}" cannot become a card (${result.reason}).` },
          { status: 422 },
        );
    }
  } catch (error) {
    console.error('[cards/discover] mint failed:', error);
    return NextResponse.json({ error: 'Could not discover that card.' }, { status: 500 });
  }
}
