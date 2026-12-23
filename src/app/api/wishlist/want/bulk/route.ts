import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_CARDS = 500;

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });

  let body: { cardIds?: unknown };
  try {
    body = (await readBody(request)) as { cardIds?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  if (
    !Array.isArray(body.cardIds) ||
    body.cardIds.length === 0 ||
    body.cardIds.length > MAX_CARDS
  ) {
    return NextResponse.json(
      { error: `cardIds must contain between 1 and ${MAX_CARDS} cards.` },
      { status: 400 },
    );
  }
  const cardIds = [
    ...new Set(
      body.cardIds
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .map((id) => id.trim()),
    ),
  ];
  if (cardIds.length === 0 || cardIds.length > MAX_CARDS) {
    return NextResponse.json({ error: 'cardIds must contain valid card ids.' }, { status: 400 });
  }

  try {
    const cards = await prisma.card.findMany({
      where: { id: { in: cardIds } },
      select: { id: true, wikiTitle: true },
    });
    if (cards.length !== cardIds.length) {
      return NextResponse.json({ error: 'One or more cards could not be found.' }, { status: 404 });
    }
    const result = await prisma.profileWishlist.createMany({
      // Alerts start off for bulk adds, as in want/category.
      data: cards.map((card) => ({
        userId,
        cardId: card.id,
        wikiTitle: card.wikiTitle,
        notify: false,
      })),
      skipDuplicates: true,
    });
    return NextResponse.json({ added: result.count }, { status: 201 });
  } catch (error) {
    console.error('[wishlist/want/bulk] failed:', error);
    return NextResponse.json({ error: 'Could not update your wishlist.' }, { status: 500 });
  }
}
