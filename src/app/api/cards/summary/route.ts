/**
 * app/api/cards/summary/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/cards/summary?id=…` - one card's article lead (extract) by
 * catalogue id, with a Wikimedia fallback for older cards that have not
 * stored their lead text yet.
 *
 * The details modal reads this only when the card in hand carries no lead
 * text: every face payload already ships `extract`, so the common path
 * never calls here. A fetched lead is cached on the card for future views.
 * Sensitivity is NOT recomputed on read; the stored `isSensitive` flag stays
 * the single render authority, so late-arriving text cannot flip a blur
 * decision after first paint.
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';
import { getArticleExtract } from '@/lib/wikipedia';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() ?? '';
  if (!id) {
    return NextResponse.json({ error: 'id is required.' }, { status: 400 });
  }

  try {
    const card = await prisma.card.findUnique({
      where: { id },
      select: { id: true, wikiTitle: true, extract: true },
    });
    if (!card) {
      return NextResponse.json({ error: 'No such card.' }, { status: 404 });
    }

    if (card.extract.trim()) {
      return NextResponse.json({ id: card.id, extract: card.extract });
    }

    const extract = await getArticleExtract(card.wikiTitle);
    if (extract) {
      // Compare against the value read above so a concurrent seed/backfill
      // that already populated a better extract cannot be overwritten.
      try {
        await prisma.card.updateMany({
          where: { id: card.id, extract: card.extract },
          data: { extract },
        });
      } catch (error) {
        // The current request can still show the fetched text; a failed
        // cache write should not turn a successful Wikipedia lookup into an
        // empty details panel.
        console.warn('[cards/summary] could not cache article text:', error);
      }
    }
    return NextResponse.json({ id: card.id, extract });
  } catch (error) {
    console.error('[cards/summary] failed:', error);
    return NextResponse.json({ error: 'Could not load the summary.' }, { status: 500 });
  }
}
