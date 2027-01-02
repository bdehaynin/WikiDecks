/**
 * `GET /api/cards/window?id=…` - what a card's window reads when it opens, in one
 * answer: the player's copies, the friends who could trade one or wish for one, their wish, and the stored
 * article lead. Each part has the shape of its own route (`cards/owned-count`, `wishlist/status`,
 * `cards/summary`), which the window asks for a part left out here: a lead not stored yet takes a
 * slow read of Wikipedia.
 */

import { NextResponse } from 'next/server';

import type { CardWindowAnswer } from '@/lib/api-client';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { friendsWantingCard, friendsWithCard } from '@/lib/server/friends-have';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in to view this.' }, { status: 401 });
  const id = new URL(request.url).searchParams.get('id')?.trim();
  if (!id || id.length > 200)
    return NextResponse.json({ error: 'A valid card id is required.' }, { status: 400 });
  try {
    const [count, card] = await Promise.all([
      prisma.userCard.count({ where: { userId, cardId: id } }),
      prisma.card.findUnique({ where: { id }, select: { wikiTitle: true, extract: true } }),
    ]);
    if (!card) return NextResponse.json({ error: 'No such card.' }, { status: 404 });
    const wish = await prisma.profileWishlist.findUnique({
      where: { userId_wikiTitle: { userId, wikiTitle: card.wikiTitle } },
      select: { notify: true },
    });
    // Somebody to trade with: who could give a card the player misses, or wants one they have.
    const friends = await (count === 0 ? friendsWithCard : friendsWantingCard)(userId, id);
    const answer: CardWindowAnswer = {
      owned: {
        count,
        ...(friends.length > 0 ? { [count === 0 ? 'friends' : 'wanting']: friends } : {}),
      },
      wish: { cardId: id, wished: wish !== null, notify: wish?.notify ?? true },
      ...(card.extract.trim() ? { text: { id, extract: card.extract } } : {}),
    };
    return NextResponse.json(answer, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('[cards/window] failed:', error);
    return NextResponse.json({ error: 'Could not load this card.' }, { status: 500 });
  }
}
