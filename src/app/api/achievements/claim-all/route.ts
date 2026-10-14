/**
 * app/api/achievements/claim-all/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/achievements/claim-all` - grant every earned, unclaimed
 * achievement's WikiCoins in one atomic transaction.
 *
 * No body. Thresholds are re-evaluated server-side (never trusted from the
 * client); a racing single-claim simply shrinks the batch instead of failing
 * it. Returns `{ claimed, totalWB, coins }` with a 200, even when there is
 * nothing to claim (empty `claimed`, zero `totalWB`).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { claimAllAchievements } from '@/lib/server/achievements';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to claim achievements.' },
      { status: 401 },
    );
  }

  try {
    const result = await claimAllAchievements(userId);
    if (result.kind === 'not_found') {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }
    return NextResponse.json(
      { claimed: result.claimed, totalWB: result.totalWB, coins: result.coins },
      { status: 200 },
    );
  } catch (error) {
    console.error('[achievements/claim-all] failed:', error);
    return NextResponse.json({ error: 'Could not claim the achievements.' }, { status: 500 });
  }
}
