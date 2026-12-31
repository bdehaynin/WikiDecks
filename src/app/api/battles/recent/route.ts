/**
 * app/api/battles/recent/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/battles/recent` - the latest finished 1v1 battles, for the
 * "Recent battles" feed on the battle and leaderboard pages. Public, like the
 * leaderboard. Opening it also wakes the bots' routine, as the battle hub does.
 */

import { NextResponse } from 'next/server';

import { sameForEveryone } from '@/lib/server/board-cache';
import { scheduleBotTick } from '@/lib/server/bots';
import { getRecentBattles } from '@/lib/server/recent-battles';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  scheduleBotTick();
  try {
    return NextResponse.json({ battles: await getRecentBattles() }, sameForEveryone(30));
  } catch (error) {
    console.error('[battles] recent battles failed:', error);
    return NextResponse.json({ error: 'Could not load recent battles.' }, { status: 500 });
  }
}
