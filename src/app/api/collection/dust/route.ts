/**
 * app/api/collection/dust/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/collection/dust` - recycle an owned copy for 1 coin.
 *
 * Body: `{ "userCardId": "…" }`. One transaction: the copy is deleted and the
 * coin credited together, so a retry can never credit twice for one copy
 * (the second attempt finds nothing and hears 404). Copies locked in an
 * ACTIVE auction or a PENDING trade are refused with 409 - deleting them
 * would strand someone else's escrow. Favorited copies are refused with
 * 400: the star is an explicit lock against accidental loss.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { FAVORITE_LOCK_CODE, FAVORITE_LOCK_MESSAGE } from '@/lib/favorites';
import { dustUserCard } from '@/lib/server/dusting';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to recycle cards.', 401);
  }

  let body: { userCardId?: unknown };
  try {
    body = (await request.json()) as { userCardId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return fail('userCardId is required.', 400);

  try {
    const result = await dustUserCard(userId, userCardId);
    switch (result.kind) {
      case 'not_found':
        return fail('Card copy not found.', 404);
      case 'favorited':
        return fail(FAVORITE_LOCK_MESSAGE, 400, { code: FAVORITE_LOCK_CODE, userCardId });
      case 'locked':
        return fail(
          result.reason === 'IN_AUCTION'
            ? 'That copy is on the auction block and cannot be recycled.'
            : result.reason === 'IN_TRADE'
              ? 'That copy is pinned in a pending trade and cannot be recycled.'
              : 'That copy is fielded in a battle and cannot be recycled until the match ends.',
          409,
          { code: result.reason === 'IN_BATTLE' ? 'COPY_IN_BATTLE' : 'COPY_LOCKED' },
        );
      case 'ok':
        return NextResponse.json(
          {
            userCardId: result.userCardId,
            coinsCredited: result.coinsCredited,
            coins: result.coins,
          },
          { status: 200 },
        );
    }
  } catch (error) {
    console.error('[collection/dust] failed:', error);
    return fail('Could not recycle the card.', 500);
  }
}
