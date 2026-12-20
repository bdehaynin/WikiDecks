/**
 * app/api/achievements/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/achievements` - the catalogue with live progress for the caller.
 *
 * Progress is evaluated on demand (thresholds, bars, claimable state), so
 * the page and the claim route below read the same truth. Signed-out
 * callers get the catalogue with everything locked: achievements double as
 * a feature tour for visitors.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { ACHIEVEMENTS } from '@/lib/achievements';
import { getAchievementProgress } from '@/lib/server/achievements';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId().catch(() => null);
  if (!userId) {
    return NextResponse.json({
      entries: ACHIEVEMENTS.map((def) => ({
        code: def.code,
        name: def.name,
        description: def.description,
        category: def.category,
        rewardWB: def.rewardWB,
        target: def.target,
        series: def.series,
        href: def.href,
        progress: 0,
        percent: 0,
        unlocked: false,
        claimed: false,
        detail: null,
      })),
    });
  }

  try {
    const result = await getAchievementProgress(userId);
    if (!result) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[achievements] failed:', error);
    return NextResponse.json({ error: 'Could not load achievements.' }, { status: 500 });
  }
}
