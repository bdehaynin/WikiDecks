/**
 * app/api/account/coins/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/account/coins?before=` - the signed-in player's WikiCoins history,
 * newest first, a page at a time. Nobody can read another player's.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { playerCoinHistory } from '@/lib/server/coin-history';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }
  const before = new URL(request.url).searchParams.get('before');
  // A `bigint` in the database holds 18 digits whatever they are.
  if (before !== null && !/^\d{1,18}$/.test(before)) {
    return NextResponse.json({ error: 'That page does not exist.' }, { status: 400 });
  }
  try {
    return NextResponse.json(
      await playerCoinHistory(userId, before === null ? null : BigInt(before)),
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    console.error('[account/coins] failed:', error);
    return NextResponse.json({ error: 'Could not load your WikiCoins history.' }, { status: 500 });
  }
}
