/** Public, aggregate-only average realised price for a catalogue card. */
import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const cardId = new URL(request.url).searchParams.get('cardId')?.trim();
  if (!cardId) return NextResponse.json({ error: 'cardId is required.' }, { status: 400 });

  try {
    const card = await prisma.card.findUnique({ where: { id: cardId }, select: { id: true } });
    if (!card) return NextResponse.json({ error: 'Card not found.' }, { status: 404 });

    const aggregate = await prisma.marketSale.aggregate({
      where: { cardId },
      _avg: { price: true },
      _count: { _all: true },
    });
    return NextResponse.json({
      cardId,
      count: aggregate._count._all,
      average: Math.round(aggregate._avg.price ?? 0),
    });
  } catch (error) {
    console.error('[market/average] failed:', error);
    return NextResponse.json({ error: 'Could not load the average sale price.' }, { status: 500 });
  }
}
