/**
 * app/api/auctions/buyout/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/buyout` - instantly buy a listing at its buyout price.
 *
 * Body: `{ "auctionId": "..." }`. One transaction: the buyer pays the full
 * price (atomic balance guard), the previous highest bidder's escrow is
 * refunded, the seller is credited minus the 5% marketplace fee (burned),
 * the copy transfers to the buyer, the auction completes with a `MarketSale`
 * row, and rival pending trades on the copy are cancelled.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { sendWebPush } from '@/lib/server/web-push';
import { buyoutAuction } from '@/lib/auctions/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to buy out a listing.', 401);
  }

  let body: { auctionId?: unknown };
  try {
    body = (await request.json()) as { auctionId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const auctionId = typeof body.auctionId === 'string' ? body.auctionId : '';
  if (!auctionId) return fail('auctionId is required.', 400);

  try {
    const result = await buyoutAuction({ auctionId, buyerId: userId });

    switch (result.kind) {
      case 'invalid':
        return fail('auctionId is required.', 400);
      case 'not_found':
        return fail('Auction not found.', 404);
      case 'not_active':
        return fail('That auction is no longer active.', 410);
      case 'ended':
        return fail('That auction has ended. Run settlement to close it.', 410, {
          code: 'AUCTION_ENDED',
        });
      case 'own_auction':
        return fail('You cannot buy out your own listing.', 403);
      case 'no_buyout':
        return fail('That listing has no buyout price. Bid on it instead.', 409, {
          code: 'NO_BUYOUT',
        });
      case 'bid_above_buyout':
        return fail('Bidding has passed the instant-buy price. Bid on it instead.', 409, {
          code: 'BID_ABOVE_BUYOUT',
        });
      case 'insufficient':
        return fail('You do not have enough WikiCoins for the buyout price.', 402, {
          code: 'INSUFFICIENT_FUNDS',
        });
      case 'contested':
        return fail('Someone just beat you to it - review the board and try again.', 409, {
          code: 'CONTESTED',
        });
      case 'ok':
        if (result.refundedBidderId)
          await sendWebPush(result.refundedBidderId, {
            title: 'A lot you bid on was bought',
            body: 'Another player used Buy now. Your WikiCoins have been refunded.',
            url: '/auctions',
            tag: `bought:${result.auctionId}`,
          });
        return NextResponse.json(
          {
            auctionId: result.auctionId,
            price: result.price,
            fee: result.fee,
            sellerReceives: result.sellerReceives,
            coinsRemaining: result.coinsRemaining,
            invalidatedTrades: result.invalidatedTrades,
          },
          { status: 200 },
        );
    }
  } catch (error) {
    console.error('[auctions/buyout] failed:', error);
    return fail('Could not complete the buyout.', 500);
  }
}
