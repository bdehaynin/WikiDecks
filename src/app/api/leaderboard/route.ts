/**
 * app/api/leaderboard/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/leaderboard` - top players and top guilds by score.
 *
 * Public: rankings are the game's shop window. Score = collection power +
 * duel-win bounty per player, summed per guild. See `lib/guilds.ts` for the
 * formula and `lib/server/guilds.ts` for the candidate bound.
 */

import { NextResponse } from 'next/server';

import { getLeaderboard } from '@/lib/server/guilds';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const board = await getLeaderboard();
    return NextResponse.json(board);
  } catch (error) {
    console.error('[leaderboard] failed:', error);
    return NextResponse.json({ error: 'Could not load the leaderboard.' }, { status: 500 });
  }
}
