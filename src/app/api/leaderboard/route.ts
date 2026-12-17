/**
 * app/api/leaderboard/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/leaderboard` - top players and top guilds by score.
 *
 * Public: rankings are the game's shop window. `players` is the all-time
 * Hall of Fame (collection power + duel-win bounty), `guilds` the weekly guild
 * board, and `weekly` the weekly players board (activity points, reset every
 * Monday) with the signed-in viewer's own standing, and `contest` the weekly
 * themed contest (`lib/contests.ts`). See `lib/guilds.ts` and
 * `lib/weekly-board.ts`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { getBattleLadder } from '@/lib/server/battle-ladder';
import { getLeaderboard } from '@/lib/server/guilds';
import { getWeeklyPlayerBoard } from '@/lib/server/player-weekly';
import { getWeeklyContestBoard } from '@/lib/server/contests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const viewerId = await getCurrentUserId();
    const [board, weekly, ladder, contest] = await Promise.all([
      getLeaderboard(),
      // A failure here must not take the whole page down: the other boards
      // still load and the view shows the weekly board as unavailable.
      getWeeklyPlayerBoard(viewerId).catch((error: unknown) => {
        console.error('[leaderboard] weekly board failed:', error);
        return null;
      }),
      getBattleLadder(viewerId).catch((error: unknown) => {
        console.error('[leaderboard] battle ladder failed:', error);
        return null;
      }),
      getWeeklyContestBoard(viewerId).catch((error: unknown) => {
        console.error('[leaderboard] weekly contest failed:', error);
        return null;
      }),
    ]);
    return NextResponse.json({ ...board, weekly, ladder, contest });
  } catch (error) {
    console.error('[leaderboard] failed:', error);
    return NextResponse.json({ error: 'Could not load the leaderboard.' }, { status: 500 });
  }
}
