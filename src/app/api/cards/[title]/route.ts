import { NextResponse } from 'next/server';

import {
  IneligibleArticleError,
  isPlausibleTitle,
  normalizeTitle,
  WikipediaNotFoundError,
} from '@/lib/wikipedia';
import { getEnvironmentCardProfile as getCardProfile } from '@/lib/server/environment-card-profiles';

export const runtime = 'nodejs';
/** Card data is derived from live metrics, so never cache the response. */
export const dynamic = 'force-dynamic';

/**
 * GET /api/cards/[title]
 *
 * Turns any Wikipedia article into a playable card on demand. This is the
 * thinnest possible wrapper around `getCardProfile` and doubles as the way to
 * eyeball the scoring engine from a browser:
 *
 *   /api/cards/Ada_Lovelace
 *   /api/cards/Taylor_Swift
 *
 * `title` is a single path segment, so underscores and URL-encoding both work.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ title: string }> }) {
  const { title } = await params;

  if (!isPlausibleTitle(title)) {
    return NextResponse.json(
      { error: `"${title}" is not a title that can become a card.` },
      { status: 400 },
    );
  }

  try {
    const profile = await getCardProfile(title);
    return NextResponse.json(profile);
  } catch (error) {
    if (error instanceof WikipediaNotFoundError) {
      return NextResponse.json(
        { error: `No article found for "${normalizeTitle(title)}".` },
        { status: 404 },
      );
    }
    if (error instanceof IneligibleArticleError) {
      return NextResponse.json({ error: error.message, reason: error.reason }, { status: 422 });
    }
    const message = error instanceof Error ? error.message : 'Unknown error';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
