/**
 * app/api/collection/dust/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/collection/dust` - recycle an owned copy for 1 coin.
 *
 * Body: `{ "userCardId": "…" }`. One transaction: the copy is deleted and the
 * coin credited together, so a retry can never credit twice for one copy
 * (the second attempt finds nothing and hears 404). Favorite copies and copies
 * committed to an auction, trade or battle are refused with 409.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { dustUserCard } from '@/lib/server/dusting';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('Sign in to discard cards.', 401);
  }

  let body: { userCardId?: unknown };
  try {
    body = (await readBody(request)) as { userCardId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  if (!userCardId) return fail('userCardId is required.', 400);

  try {
    const result = await dustUserCard(userId, userCardId);
    switch (result.kind) {
      case 'not_found':
        return fail('You no longer have this card.', 404);
      case 'locked':
        if (result.reason === 'FAVORITE') {
          return fail('Remove this card from favorites before discarding it.', 409, {
            code: 'COPY_FAVORITED',
          });
        }
        if (result.reason === 'SHOWCASE') {
          return fail('Take this card out of your showcase before discarding it.', 409, {
            code: 'COPY_IN_SHOWCASE',
          });
        }
        return fail(
          result.reason === 'IN_AUCTION'
            ? 'This card is listed at auction and cannot be discarded.'
            : result.reason === 'IN_TRADE'
              ? 'This card is included in a pending trade and cannot be discarded.'
              : 'This card is in a battle and cannot be discarded until it ends.',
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
    return fail('Could not discard the card.', 500);
  }
}
