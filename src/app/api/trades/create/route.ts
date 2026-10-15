/**
 * app/api/trades/create/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/trades/create` - propose a card swap to another player.
 *
 * Body: `{ "receiverId", "senderCardIds": […], "receiverCardIds": […],
 * "senderNote"?, "senderCoins"?, "receiverCoins"? }`. Both sides pin exact
 * owned copies (1-6 each, no overlap); ownership on both sides and auction
 * locks are verified before the proposal is stored. Coin stakes are whole
 * wikicoins quoted now and re-checked at acceptance.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { FAVORITE_LOCK_CODE, FAVORITE_LOCK_MESSAGE } from '@/lib/favorites';
import { createTrade } from '@/lib/server/trades';
import { parseTradeProposal } from '@/lib/trades';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to propose a trade.', 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = parseTradeProposal(body);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'RECEIVER_REQUIRED':
        return fail('receiverId is required.', 400);
      case 'EMPTY_SIDE':
        return fail(
          parsed.side === 'SENDER'
            ? 'Offer at least one of your cards.'
            : 'Request at least one of their cards.',
          400,
        );
      case 'TOO_MANY_CARDS':
        return fail('At most 6 cards per side.', 400);
      case 'DUPLICATE_CARD':
        return fail('A card cannot be on both sides of the trade.', 400);
      case 'NOTE_TOO_LONG':
        return fail('Notes must be 280 characters or fewer.', 400);
      case 'BAD_COINS':
        return fail('Coin stakes must be whole non-negative WikiCoins.', 400);
    }
  }

  if (parsed.input.receiverId === userId) {
    return fail('You cannot trade with yourself.', 400);
  }

  try {
    const result = await createTrade(userId, parsed.input);
    switch (result.kind) {
      case 'receiver_not_found':
        return fail('Player not found.', 404);
      case 'self_trade':
        return fail('You cannot trade with yourself.', 400);
      case 'not_owned':
        return fail(
          result.side === 'SENDER'
            ? 'You no longer own one of the offered cards.'
            : 'They no longer own one of the requested cards.',
          409,
          { code: 'STALE_OWNERSHIP', userCardId: result.userCardId },
        );
      case 'locked':
        return fail('One of those cards is on the auction block.', 409, {
          code: 'LOCKED_IN_AUCTION',
          userCardId: result.userCardId,
        });
      case 'favorited':
        return fail(FAVORITE_LOCK_MESSAGE, 400, {
          code: FAVORITE_LOCK_CODE,
          userCardId: result.userCardId,
        });
      case 'insufficient_funds':
        return fail('You cannot cover the WikiCoin stake on your side.', 409, {
          code: 'INSUFFICIENT_FUNDS',
        });
      case 'ok':
        return NextResponse.json({ trade: result.trade }, { status: 201 });
    }
  } catch (error) {
    console.error('[trades/create] failed:', error);
    return fail('Could not propose the trade.', 500);
  }
}
