/**
 * app/api/auctions/[id]/live/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/auctions/[id]/live` - price, leader and clock of one lot.
 *
 * An open lot page reads it every few seconds while players are bidding, so
 * it stays one small query. Signed in only, like the bid history.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { lotStanding } from '@/lib/server/lot-standing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in to follow a lot.' }, { status: 401 });
  }
  try {
    const lot = await lotStanding((await params).id, userId);
    if (!lot) return NextResponse.json({ error: 'Auction not found.' }, { status: 404 });
    return NextResponse.json({ lot });
  } catch (error) {
    console.error('[auctions/live] failed:', error);
    return NextResponse.json({ error: 'Could not load the lot.' }, { status: 500 });
  }
}
