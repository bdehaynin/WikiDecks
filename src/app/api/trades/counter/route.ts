/**
 * app/api/trades/counter/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/trades/counter` - answer a pending proposal with a
 * counter-proposal.
 *
 * Body: `{ "tradeId", "senderCardIds": […], "receiverCardIds": […],
 * "senderNote"?, "senderCoins"?, "receiverCoins"? }`. Only the proposal's
 * receiver may counter, and only back to the same partner. The original is
 * rejected (stamped with the counter note) and a fresh trade goes out with
 * the roles swapped, all in one transaction - see
 * `counterTrade` in `lib/server/trades.ts`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { counterTrade } from '@/lib/server/trades';
import { parseTradeProposal, TRADE_PENDING_PER_PLAYER, TRADE_PENDING_TOTAL } from '@/lib/trades';
import { giftRefusalMessage } from '@/lib/fair-play';
import { readBody } from '@/lib/server/read-body';
import { isTransactionConflict } from '@/lib/server/transaction-errors';
import { pushTradeOffer } from '@/lib/server/friend-push';
import { notePlayed } from '@/lib/server/note-played';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to counter a trade.', 401);
  }

  let body: Record<string, unknown>;
  try {
    body = (await readBody(request)) as Record<string, unknown>;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const tradeId = typeof body.tradeId === 'string' ? body.tradeId : '';
  if (!tradeId) return fail('tradeId is required.', 400);

  const parsed = parseTradeProposal(body);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'RECEIVER_REQUIRED':
        return fail('receiverId is required.', 400);
      case 'EMPTY_OFFER':
        return fail('Add a card or WikiCoins to at least one side of the offer.', 400);
      case 'DUPLICATE_CARD':
        return fail('A card cannot be on both sides of the trade.', 400);
      case 'NOTE_TOO_LONG':
        return fail('Notes must be 280 characters or fewer.', 400);
      case 'BAD_COINS':
        return fail('Coin stakes must be whole non-negative WikiCoins.', 400);
    }
  }

  try {
    const result = await counterTrade(userId, tradeId, parsed.input);
    switch (result.kind) {
      case 'not_found':
        return fail('Trade not found.', 404);
      case 'not_pending':
        return fail('That offer was withdrawn or already settled.', 410);
      case 'forbidden':
        return fail('Only the receiver can counter that trade, back to its sender.', 403);
      case 'receiver_not_found':
        return fail('Player not found.', 404);
      case 'unavailable':
        return fail(`${result.username} is not available right now.`, 403);
      case 'not_friends':
        return fail(`You can only trade with friends, and ${result.username} is not one.`, 403, {
          code: 'NOT_FRIENDS',
        });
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
        return fail('One of these cards is in an auction.', 409, {
          code: 'LOCKED_IN_AUCTION',
          userCardId: result.userCardId,
        });
      case 'favorite':
        return fail(
          result.side === 'SENDER'
            ? 'One of your offered cards is a favorite. Remove it from your favorites to trade it.'
            : 'One of the requested cards is not available for trade.',
          409,
          { code: 'CARD_FAVORITED', userCardId: result.userCardId },
        );
      case 'too_many_pending':
        return fail(
          result.scope === 'player'
            ? `You already have ${TRADE_PENDING_PER_PLAYER} offers waiting for ${result.username}. Wait for an answer or cancel one first.`
            : `You already have ${TRADE_PENDING_TOTAL} offers waiting for an answer. Cancel one or wait for replies first.`,
          429,
          { code: 'TOO_MANY_PENDING' },
        );
      case 'already_offered':
        return fail(`This offer is already waiting for ${result.username}’s answer.`, 409, {
          code: 'ALREADY_OFFERED',
        });
      case 'gift_limit':
        return fail(giftRefusalMessage(result.refusal, userId, result.username), 409, {
          code: 'GIFT_LIMIT',
        });
      case 'insufficient_funds':
        return fail('You cannot cover the WikiCoin stake on your side.', 409, {
          code: 'INSUFFICIENT_FUNDS',
        });
      case 'ok':
        await notePlayed(userId);
        await pushTradeOffer(result.trade.id);
        return NextResponse.json({ trade: result.trade }, { status: 201 });
    }
  } catch (error) {
    if (isTransactionConflict(error))
      return fail('These cards are busy right now. Try again in a moment.', 409, { code: 'BUSY' });
    console.error('[trades/counter] failed:', error);
    return fail('Could not send the counter-offer.', 500);
  }
}
