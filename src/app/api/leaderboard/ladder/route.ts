/**
 * app/api/leaderboard/ladder/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/leaderboard/ladder` - this month's ranked Wiki Battle ladder
 * (`lib/battle-rating.ts`), with the viewer's and friends' standings and the
 * viewer's friend ids for the Friends filter.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getBattleLadder } from '@/lib/server/battle-ladder';
import { leaderboardFriendIds } from '@/lib/server/leaderboard-friends';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const viewerId = await getCurrentUserId();
    const friendIds = await leaderboardFriendIds(viewerId).catch((error: unknown) => {
      console.error('[leaderboard] friends failed:', error);
      return [];
    });
    const ladder = await getBattleLadder(viewerId, new Date(), friendIds);
    return NextResponse.json({ ladder, friendIds });
  } catch (error) {
    console.error('[leaderboard] battle ladder failed:', error);
    return NextResponse.json({ error: 'Could not load the battle ladder.' }, { status: 500 });
  }
}
