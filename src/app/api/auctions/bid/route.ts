/**
 * app/api/auctions/bid/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/bid` - place an escrowed bid on an ACTIVE auction.
 *
 * Body: `{ "auctionId": "...", "amount": 150 }`.
 *
 * The bid deducts `amount` from the bidder immediately (atomic
 * `UPDATE ... WHERE coins >= amount`, so two concurrent bids cannot both
 * spend the same coins) and refunds the previous highest bidder in the same
 * transaction. See `lib/auctions/engine.ts` and `lib/auctions/index.ts`.
 */

import { NextResponse } from 'next/server';
import { notifyOutbid } from '@/lib/server/outbid-notice';

import { getCurrentUserId } from '@/lib/auth/session';
import { placeBid } from '@/lib/auctions/engine';
import { recentBidMessage } from '@/lib/fair-play';
import { readBody } from '@/lib/server/read-body';
import { lotAfterBid } from '@/lib/server/lot-standing';
import { notePlayed } from '@/lib/server/note-played';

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

  let body: { auctionId?: unknown; amount?: unknown; maxBid?: unknown };
  try {
    body = (await readBody(request)) as { auctionId?: unknown; amount?: unknown; maxBid?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const auctionId = typeof body.auctionId === 'string' ? body.auctionId : '';
  const amount = typeof body.amount === 'number' ? Math.floor(body.amount) : NaN;
  const maxBid =
    body.maxBid === undefined || body.maxBid === null
      ? undefined
      : typeof body.maxBid === 'number'
        ? Math.floor(body.maxBid)
        : NaN;
  if (!auctionId) return fail('auctionId is required.', 400);
  if (!Number.isInteger(amount) || amount < 1) {
    return fail('amount must be a positive integer WikiCoin value.', 400);
  }
  if (maxBid !== undefined && (!Number.isInteger(maxBid) || maxBid < amount)) {
    return fail('maxBid must be a whole number at or above your bid.', 400);
  }

  try {
    const result = await placeBid({ auctionId, bidderId: userId, amount, maxBid });

    switch (result.kind) {
      case 'invalid':
        return fail(
          result.reason === 'BAD_MAX_BID'
            ? 'maxBid must be a whole number at or above your bid.'
            : 'amount must be a positive integer WikiCoin value.',
          400,
        );
      case 'not_found':
        return fail('Auction not found.', 404);
      case 'not_active':
        return fail('That auction is no longer active.', 410, await lotAfterBid(auctionId, userId));
      case 'ended':
        return fail('That auction has ended.', 410, {
          code: 'AUCTION_ENDED',
          ...(await lotAfterBid(auctionId, userId)),
        });
      case 'own_auction':
        return fail('You cannot bid on your own listing.', 403);
      case 'too_low':
        return fail(`That bid is too low. The minimum is ${result.minimum} WikiCoins.`, 409, {
          code: 'BID_TOO_LOW',
          minimum: result.minimum,
          ...(await lotAfterBid(auctionId, userId)),
        });
      case 'over_limit':
        return fail(recentBidMessage(result.limit), 403, {
          code: 'BID_LIMIT',
          limit: result.limit,
        });
      case 'insufficient':
        return fail('You do not have enough WikiCoins for that bid.', 402, {
          code: 'INSUFFICIENT_FUNDS',
          minimum: result.minimum,
        });
      case 'outpaced':
        return fail('Someone bid just before you. Check the new price and bid again.', 409, {
          code: 'OUTPACED',
          ...(await lotAfterBid(auctionId, userId)),
        });
      case 'ok':
        await notePlayed(userId);
        if (result.outbidBidderId) {
          await notifyOutbid(result.outbidBidderId, result.auctionId, result.amount);
        }
        return NextResponse.json(
          {
            auctionId: result.auctionId,
            amount: result.amount,
            coinsRemaining: result.coinsRemaining,
            outbidBidderId: result.outbidBidderId,
            extended: result.extended,
            proxyDefended: result.defended,
            leadingBid: result.leadingBid,
            expiresAt: result.expiresAt.toISOString(),
            ...(await lotAfterBid(auctionId, userId)),
          },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[auctions/bid] failed:', error);
    return fail('Could not place the bid.', 500);
  }
}
