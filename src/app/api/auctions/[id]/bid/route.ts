/**
 * app/api/auctions/[id]/bid/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/[id]/bid` - bid on a listing.
 *
 * Body: `{ "amount": 150 }` to place an escrowed bid. The auction id comes
 * from the path; a body `auctionId`, if present, must match it.
 *
 * A thin wrapper over `lib/auctions/engine.ts` - one atomic transaction (see
 * the engine docs for the escrow model). The legacy flat route
 * (`/api/auctions/bid`) shares the same engine, so the two URL shapes cannot
 * drift apart.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { notifyOutbid } from '@/lib/server/outbid-notice';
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

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to bid.', 401);
  }

  const { id: auctionId } = await params;
  if (!auctionId) return fail('Auction id is required.', 400);

  let body: { amount?: unknown; buyout?: unknown; auctionId?: unknown; maxBid?: unknown };
  try {
    body = (await readBody(request)) as {
      amount?: unknown;
      buyout?: unknown;
      auctionId?: unknown;
      maxBid?: unknown;
    };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  if (typeof body.auctionId === 'string' && body.auctionId !== auctionId) {
    return fail('Body auctionId does not match the URL.', 400);
  }

  // Instant-buy branch.
  // Buy now was retired on 2026-12-18 so every lot goes to auction. Old pages
  // may still send it; nothing moves.
  if (body.buyout === true) {
    return fail('Buy now is no longer available. Place a bid instead.', 410, {
      code: 'BUY_NOW_RETIRED',
    });
  }

  // Escrowed-bid branch.
  const amount = typeof body.amount === 'number' ? Math.floor(body.amount) : NaN;
  const maxBid =
    body.maxBid === undefined || body.maxBid === null
      ? undefined
      : typeof body.maxBid === 'number'
        ? Math.floor(body.maxBid)
        : NaN;
  if (!Number.isInteger(amount) || amount < 1) {
    return fail('Provide a positive integer "amount".', 400);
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
            : 'Provide a positive integer "amount".',
          400,
        );
      case 'not_found':
        return fail('Auction not found.', 404);
      case 'not_active':
        return fail('That auction is no longer active.', 410, await lotAfterBid(auctionId, userId));
      case 'ended':
        return fail('That auction has ended. Run settlement to close it.', 410, {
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
    console.error('[auctions/[id]/bid] failed:', error);
    return fail('Could not place the bid.', 500);
  }
}
