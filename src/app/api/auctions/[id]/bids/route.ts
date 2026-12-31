/**
 * app/api/auctions/[id]/bids/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/auctions/[id]/bids` - every escrowed bid on a listing,
 * newest first.
 *
 * Signed in only (bidder names are player data, not public catalogue).
 * Bid rows are the escrow audit trail: the table reads them directly, so
 * what the history shows is exactly what the money did.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { lotBids } from '@/lib/server/lot-bids';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to see bids.' }, { status: 401 });
  }

  const { id: auctionId } = await params;
  if (!auctionId) {
    return NextResponse.json({ error: 'Auction id is required.' }, { status: 400 });
  }

  try {
    const auction = await prisma.auction.findUnique({
      where: { id: auctionId },
      select: { id: true },
    });
    if (!auction) {
      return NextResponse.json({ error: 'Auction not found.' }, { status: 404 });
    }

    return NextResponse.json({ auctionId, bids: await lotBids(auctionId) });
  } catch (error) {
    console.error('[auctions/bids] failed:', error);
    return NextResponse.json({ error: 'Could not load the bids.' }, { status: 500 });
  }
}
