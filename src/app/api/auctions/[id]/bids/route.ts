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
import { avatarCardSelect, toAvatarCardView } from '@/lib/avatar';
import { prisma } from '@/lib/prisma';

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

    const bids = await prisma.bid.findMany({
      where: { auctionId },
      select: {
        id: true,
        amount: true,
        createdAt: true,
        bidder: {
          select: {
            id: true,
            username: true,
            avatarCardId: true,
            avatarFocalX: true,
            avatarFocalY: true,
            avatarFrame: true,
            avatarCard: { select: avatarCardSelect },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json({
      auctionId,
      bids: bids.map((bid) => ({
        id: bid.id,
        amount: bid.amount,
        bidder: bid.bidder.username,
        bidderId: bid.bidder.id,
        avatarCard: toAvatarCardView(bid.bidder),
        createdAt: bid.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('[auctions/bids] failed:', error);
    return NextResponse.json({ error: 'Could not load the bids.' }, { status: 500 });
  }
}
