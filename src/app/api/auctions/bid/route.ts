/**
 * app/api/auctions/bid/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/bid` — place an escrowed bid on an ACTIVE auction.
 *
 * Body: `{ "auctionId": "...", "amount": 150 }`.
 *
 * The bid deducts `amount` from the bidder immediately (atomic
 * `UPDATE ... WHERE coins >= amount`, so two concurrent bids cannot both
 * spend the same coins) and refunds the previous highest bidder in the same
 * transaction. See `lib/auctions/engine.ts` and `lib/auctions/index.ts`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { placeBid } from '@/lib/auctions/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to bid.', 401);
  }

  let body: { auctionId?: unknown; amount?: unknown };
  try {
    body = (await request.json()) as { auctionId?: unknown; amount?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const auctionId = typeof body.auctionId === 'string' ? body.auctionId : '';
  const amount = typeof body.amount === 'number' ? Math.floor(body.amount) : NaN;
  if (!auctionId) return fail('auctionId is required.', 400);
  if (!Number.isInteger(amount) || amount < 1) {
    return fail('amount must be a positive integer coin value.', 400);
  }

  try {
    const result = await placeBid({ auctionId, bidderId: userId, amount });

    switch (result.kind) {
      case 'invalid':
        return fail('amount must be a positive integer coin value.', 400);
      case 'not_found':
        return fail('Auction not found.', 404);
      case 'not_active':
        return fail('That auction is no longer active.', 410);
      case 'ended':
        return fail('That auction has ended. Run settlement to close it.', 410, {
          code: 'AUCTION_ENDED',
        });
      case 'own_auction':
        return fail('You cannot bid on your own listing.', 403);
      case 'already_owned':
        return fail('You already own that card, so there is nothing to win.', 409, {
          code: 'ALREADY_OWNED',
        });
      case 'too_low':
        return fail(`That bid is too low. The minimum is ${result.minimum} coins.`, 409, {
          code: 'BID_TOO_LOW',
          minimum: result.minimum,
        });
      case 'insufficient':
        return fail('You do not have enough coins for that bid.', 402, {
          code: 'INSUFFICIENT_FUNDS',
          minimum: result.minimum,
        });
      case 'ok':
        return NextResponse.json(
          {
            auctionId: result.auctionId,
            amount: result.amount,
            coinsRemaining: result.coinsRemaining,
            outbidBidderId: result.outbidBidderId,
          },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[auctions/bid] failed:', error);
    return fail('Could not place the bid.', 500);
  }
}
