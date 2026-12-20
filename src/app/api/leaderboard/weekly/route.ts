/**
 * app/api/leaderboard/weekly/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/leaderboard/weekly` - the leaderboard's Weekly tab: the Battle
 * race (weekly players board, `lib/weekly-board.ts`), the Theme contest
 * (`lib/contests.ts`) and the weekly guild board, plus the viewer's friend
 * ids for the Friends filter. Friends' rows are included wherever they rank.
 *
 * Each board fails on its own (null) so one bad query never blanks the tab.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getWeeklyContestBoard } from '@/lib/server/contests';
import { getGuildBoard } from '@/lib/server/guilds';
import { leaderboardFriendIds } from '@/lib/server/leaderboard-friends';
import { getWeeklyPlayerBoard } from '@/lib/server/player-weekly';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function orNull<T>(label: string) {
  return (error: unknown): T | null => {
    console.error(`[leaderboard] ${label} failed:`, error);
    return null;
  };
}

export async function GET() {
  try {
    const viewerId = await getCurrentUserId();
    const friendIds = await leaderboardFriendIds(viewerId).catch(orNull<string[]>('friends'));
    const ids = friendIds ?? [];
    const now = Date.now();
    const [weekly, contest, guilds] = await Promise.all([
      getWeeklyPlayerBoard(viewerId, now, ids).catch(orNull('weekly board')),
      getWeeklyContestBoard(viewerId, now, ids).catch(orNull('weekly contest')),
      getGuildBoard(now).catch(orNull('guild board')),
    ]);
    return NextResponse.json({ weekly, contest, guilds, friendIds: ids });
  } catch (error) {
    console.error('[leaderboard] weekly failed:', error);
    return NextResponse.json({ error: 'Could not load the leaderboard.' }, { status: 500 });
  }
}
