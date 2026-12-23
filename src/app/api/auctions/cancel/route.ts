/**
 * app/api/auctions/cancel/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions/cancel` - withdraw an unbid ACTIVE listing.
 *
 * Body: `{ "auctionId": "..." }`. Seller-only. Listings that already hold a
 * bid cannot be cancelled - the bidder's escrow is committed, and the
 * seller's way out is to let the clock run and collect the sale.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { cancelAuction } from '@/lib/auctions/engine';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to cancel a listing.', 401);
  }

  let body: { auctionId?: unknown };
  try {
    body = (await readBody(request)) as { auctionId?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const auctionId = typeof body.auctionId === 'string' ? body.auctionId : '';
  if (!auctionId) return fail('auctionId is required.', 400);

  try {
    const result = await cancelAuction({ auctionId, sellerId: userId });
    switch (result.kind) {
      case 'invalid':
        return fail('auctionId is required.', 400);
      case 'not_found':
        return fail('Auction not found.', 404);
      case 'forbidden':
        return fail('You can only cancel your own listings.', 403);
      case 'not_active':
        return fail('That auction is no longer active.', 410);
      case 'has_bids':
        return fail('Listings with bids cannot be cancelled. Let the auction finish.', 409);
      case 'ok':
        return NextResponse.json({ auctionId: result.auctionId, status: 'CANCELLED' });
    }
  } catch (error) {
    console.error('[auctions/cancel] failed:', error);
    return fail('Could not cancel the listing.', 500);
  }
}
