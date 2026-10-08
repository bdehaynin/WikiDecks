/**
 * app/api/auctions/bids/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/auctions/bids` — the bidder's dashboard.
 *
 * `active`: live auctions the caller has bid on (latest escrowed amount per
 * auction, whether they hold the standing bid). `history`: settled auctions
 * they touched. Derived from their `Bid` rows so refunded, outbid attempts
 * still appear — escrow movements stay visible after the coins return.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { listMyBids } from '@/lib/server/auctions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to see your bids.' }, { status: 401 });
  }

  try {
    return NextResponse.json(await listMyBids(userId));
  } catch (error) {
    console.error('[auctions/bids] failed:', error);
    return NextResponse.json({ error: 'Could not load your bids.' }, { status: 500 });
  }
}
