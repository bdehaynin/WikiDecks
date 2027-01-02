/**
 * app/api/trades/respond/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/trades/respond` - answer a trade proposal.
 *
 * Body: `{ "tradeId": "…", "action": "ACCEPT" | "REJECT" | "CANCEL" }`.
 * The receiver accepts or rejects; the sender cancels. ACCEPT runs the
 * atomic swap (ownership rewrites, ACCEPTED stamp, rival-trade and auction
 * invalidation) in one transaction - see `lib/server/trades.ts`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { giftRefusalMessage } from '@/lib/fair-play';
import { respondTrade, type RespondAction } from '@/lib/server/trades';
import { readBody } from '@/lib/server/read-body';
import { isTransactionConflict } from '@/lib/server/transaction-errors';
import { pushTradeAnswer } from '@/lib/server/friend-push';
import { notePlayed } from '@/lib/server/note-played';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

const ACTIONS: readonly RespondAction[] = ['ACCEPT', 'REJECT', 'CANCEL'];

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to answer a trade.', 401);
  }

  let body: { tradeId?: unknown; action?: unknown };
  try {
    body = (await readBody(request)) as { tradeId?: unknown; action?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const tradeId = typeof body.tradeId === 'string' ? body.tradeId : '';
  const action = ACTIONS.find((candidate) => candidate === body.action) ?? null;
  if (!tradeId) return fail('tradeId is required.', 400);
  if (!action) return fail('action must be one of ACCEPT, REJECT, CANCEL.', 400);

  try {
    const result = await respondTrade(userId, tradeId, action);
    switch (result.kind) {
      case 'not_found':
        return fail('Trade not found.', 404);
      case 'not_pending':
        return fail('That offer was withdrawn or already settled.', 410);
      case 'forbidden':
        return fail(result.detail, 403);
      case 'stale':
        return fail('One of the cards changed hands. The trade can no longer complete.', 409, {
          code: 'STALE_OWNERSHIP',
          userCardId: result.userCardId,
        });
      case 'locked':
        return fail('One of these cards is in an auction.', 409, {
          code: 'LOCKED_IN_AUCTION',
          userCardId: result.userCardId,
        });
      case 'battle_locked':
        return fail('One of these cards is in a battle. Try again when it ends.', 409, {
          code: 'COPY_IN_BATTLE',
          userCardId: result.userCardId,
        });
      case 'favorite':
        return fail(
          result.side === 'RECEIVER'
            ? 'One of your cards in this offer is a favorite. Remove it from your favorites to accept.'
            : 'The other player marked one of their cards in this offer as a favorite, so it cannot be traded.',
          409,
          { code: 'FAVORITE', userCardId: result.userCardId },
        );
      case 'insufficient_funds':
        return fail(
          result.side === 'RECEIVER'
            ? 'You do not have enough WikiCoins to accept this offer.'
            : 'The other player no longer has the WikiCoins they offered.',
          409,
          { code: 'INSUFFICIENT_FUNDS' },
        );
      case 'gift_limit':
        return fail(giftRefusalMessage(result.refusal, userId), 409, { code: 'GIFT_LIMIT' });
      case 'ok':
        if (action === 'ACCEPT') await notePlayed(userId);
        if (action !== 'CANCEL') await pushTradeAnswer(result.tradeId);
        return NextResponse.json({
          tradeId: result.tradeId,
          status: result.status,
          invalidatedTrades: result.invalidatedTrades,
          invalidatedAuctions: result.invalidatedAuctions,
        });
    }
  } catch (error) {
    if (isTransactionConflict(error))
      return fail('These cards are busy right now. Try again in a moment.', 409, { code: 'BUSY' });
    console.error('[trades/respond] failed:', error);
    return fail('Could not answer the trade.', 500);
  }
}
