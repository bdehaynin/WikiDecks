/**
 * app/api/guilds/wishlist/gift/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/guilds/wishlist/gift` - give a spare copy to a guildmate who
 * wants it.
 *
 * Body: `{ "userCardId": "…" }`. The copy must be yours, off the auction
 * block, out of pending trades, and a true spare (your binder keeps one).
 * Somebody in your guild must hunt exactly that article, and they must be
 * under their daily gift cap (1 card received/day). Rarity points flow to
 * the monthly board on success.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { untilTomorrow } from '@/lib/leaderboard-hints';
import { pushGuildGift } from '@/lib/server/friend-push';
import { giftWishlistCard } from '@/lib/server/guilds';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to gift a card.', 401);
  }

  let body: { userCardId?: unknown; wishlistId?: unknown };
  try {
    body = (await readBody(request)) as { userCardId?: unknown; wishlistId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return fail('userCardId is required.', 400);

  try {
    const result = await giftWishlistCard(
      userId,
      userCardId,
      Date.now(),
      typeof body.wishlistId === 'string' ? body.wishlistId : undefined,
    );
    switch (result.kind) {
      case 'not_member':
        return fail('Join a guild to gift cards to members.', 403, { code: 'NOT_IN_GUILD' });
      case 'not_owned':
        return fail('You can only gift copies you own.', 403);
      case 'not_duplicate':
        return fail('This is your only copy. You need a second one to gift it.', 400, {
          code: 'NOT_DUPLICATE',
        });
      case 'locked':
        return fail(
          'This card is a favorite, on your profile, or in an auction, trade or battle.',
          409,
          {
            code: 'COPY_LOCKED',
          },
        );
      case 'no_wishlist':
        return fail('This request is already filled or removed.', 404);
      case 'not_wanted':
        return fail(
          body.wishlistId
            ? 'Someone already gifted this card, or the request was removed.'
            : 'No guild members have this card on their wishlist.',
          404,
          { code: 'NOT_WANTED' },
        );
      case 'self_gift':
        return fail('You cannot gift your own wishlist.', 400);
      case 'capped':
        return fail(
          `That player already received a gifted card today. Try again in ${untilTomorrow()}.`,
          429,
          {
            code: 'GIFT_CAP',
          },
        );
      case 'ok':
        await pushGuildGift(userId, result.receiverId, result.displayTitle);
        return NextResponse.json(
          {
            userCardId: result.userCardId,
            cardId: result.cardId,
            displayTitle: result.displayTitle,
            points: result.points,
            receiverId: result.receiverId,
          },
          { status: 200 },
        );
    }
  } catch (error) {
    console.error('[guilds/wishlist/gift] failed:', error);
    return fail('Could not gift that card.', 500);
  }
}
