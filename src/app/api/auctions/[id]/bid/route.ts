/**
 * app/api/auctions/[id]/bid/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/[id]/bid` — bid on a listing, or buy it out.
 *
 * Body: `{ "amount": 150 }` to place an escrowed bid, or `{ "buyout": true }`
 * to pay the seller's instant-buy price. The auction id comes from the path;
 * a body `auctionId`, if present, must match it.
 *
 * Both branches are thin wrappers over `lib/auctions/engine.ts` — one atomic
 * transaction each (see the engine docs for the escrow model). The legacy
 * flat routes (`/api/auctions/bid`, `/api/auctions/buyout`) share the same
 * engine, so the two URL shapes cannot drift apart.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { buyoutAuction, placeBid } from '@/lib/auctions/engine';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to bid.', 401);
  }

  const { id: auctionId } = await params;
  if (!auctionId) return fail('Auction id is required.', 400);

  let body: { amount?: unknown; buyout?: unknown; auctionId?: unknown };
  try {
    body = (await request.json()) as { amount?: unknown; buyout?: unknown; auctionId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  if (typeof body.auctionId === 'string' && body.auctionId !== auctionId) {
    return fail('Body auctionId does not match the URL.', 400);
  }

  // Instant-buy branch.
  if (body.buyout === true) {
    try {
      const result = await buyoutAuction({ auctionId, buyerId: userId });

      switch (result.kind) {
        case 'invalid':
          return fail('Auction id is required.', 400);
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
        case 'already_owned':
          return fail('You already own that card, so there is nothing to win.', 409, {
            code: 'ALREADY_OWNED',
          });
        case 'insufficient':
          return fail('You do not have enough coins for the buyout price.', 402, {
            code: 'INSUFFICIENT_FUNDS',
          });
        case 'ok':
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
      console.error('[auctions/[id]/bid] buyout failed:', error);
      return fail('Could not complete the buyout.', 500);
    }
  }

  // Escrowed-bid branch.
  const amount = typeof body.amount === 'number' ? Math.floor(body.amount) : NaN;
  if (!Number.isInteger(amount) || amount < 1) {
    return fail('Provide either a positive integer "amount" or "buyout": true.', 400);
  }

  try {
    const result = await placeBid({ auctionId, bidderId: userId, amount });

    switch (result.kind) {
      case 'invalid':
        return fail('Provide either a positive integer "amount" or "buyout": true.', 400);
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
    console.error('[auctions/[id]/bid] failed:', error);
    return fail('Could not place the bid.', 500);
  }
}
