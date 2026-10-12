/**
 * app/api/cards/summary/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/cards/summary?id=…` - one card's article lead (extract) by
 * catalogue id.
 *
 * The details modal reads this only when the card in hand carries no lead
 * text: every face payload already ships `extract`, so the common path
 * never calls here. Returns the stored lead verbatim - sensitivity is NOT
 * recomputed on read; the stored `isSensitive` flag (resolved at seed/mint
 * time against title, lead, categories and file data) stays the single
 * render authority, so late-arriving text can never flip a blur decision
 * after first paint.
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';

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
      select: { id: true, extract: true },
    });
    if (!card) {
      return NextResponse.json({ error: 'No such card.' }, { status: 404 });
    }
    return NextResponse.json({ id: card.id, extract: card.extract });
  } catch (error) {
    console.error('[cards/summary] failed:', error);
    return NextResponse.json({ error: 'Could not load the summary.' }, { status: 500 });
  }
}
