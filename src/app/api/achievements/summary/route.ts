/**
 * app/api/achievements/summary/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/achievements/summary` - how many rewards wait on the
 * Achievements page (achievements reached but unclaimed, plus finished
 * weekly quests and the weekly bonus), for the menu badge.
 *
 * Reading progress also records goals the player has just reached, so the
 * bell can list them and the reward stays earned if the number drops.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { countReadyAchievements } from '@/lib/server/achievements';
import { weeklyQuestBoard } from '@/lib/server/weekly-quests';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId().catch(() => null);
  if (!userId) return NextResponse.json({ ready: 0 });

  try {
    const [achievements, board] = await Promise.all([
      countReadyAchievements(userId),
      weeklyQuestBoard(userId),
    ]);
    const quests = board.quests.filter((quest) => quest.done && !quest.claimed).length;
    const bonus = board.bonus.ready && !board.bonus.claimed ? 1 : 0;
    return NextResponse.json({ ready: (achievements ?? 0) + quests + bonus });
  } catch (error) {
    console.error('[achievements/summary] failed:', error);
    return NextResponse.json({ error: 'Could not count rewards.' }, { status: 500 });
  }
}
