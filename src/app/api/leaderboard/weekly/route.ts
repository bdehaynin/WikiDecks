/**
 * app/api/leaderboard/weekly/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/leaderboard/weekly` - this week's guild board and last week's paid
 * guilds, on the Rankings tab. Null when it could not be read, so the rest of the tab still shows.
 */

import { NextResponse } from 'next/server';

import { sameForEveryone } from '@/lib/server/board-cache';
import { lastWeekWinners } from '@/lib/server/guild-weekly';
import { getGuildBoard } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const now = Date.now();
    const [guilds, lastWeek] = await Promise.all([getGuildBoard(now), lastWeekWinners(now)]);
    return NextResponse.json({ guilds, lastWeek }, sameForEveryone(60));
  } catch (error) {
    console.error('[leaderboard] guild board failed:', error);
    return NextResponse.json({ guilds: null, lastWeek: [] });
  }
}
