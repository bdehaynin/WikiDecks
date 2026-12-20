/**
 * app/api/leaderboard/fame/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/leaderboard/fame?period=season|all` - the Hall of Fame. `season`
 * (the default) ranks the cards added this UTC month and resets on the 1st;
 * `all` is the all-time score. Includes the viewer's row and their friends'
 * rows wherever they rank, plus their friend ids for the Friends filter.
 */

import { NextResponse, type NextRequest } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getHallOfFame, type FamePeriod } from '@/lib/server/guilds';
import { leaderboardFriendIds } from '@/lib/server/leaderboard-friends';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const period: FamePeriod =
    request.nextUrl.searchParams.get('period') === 'all' ? 'all' : 'season';
  try {
    const viewerId = await getCurrentUserId();
    const friendIds = await leaderboardFriendIds(viewerId).catch((error: unknown) => {
      console.error('[leaderboard] friends failed:', error);
      return [];
    });
    const fame = await getHallOfFame(viewerId, period, friendIds);
    return NextResponse.json({ fame, friendIds });
  } catch (error) {
    console.error('[leaderboard] hall of fame failed:', error);
    return NextResponse.json({ error: 'Could not load the Hall of Fame.' }, { status: 500 });
  }
}
