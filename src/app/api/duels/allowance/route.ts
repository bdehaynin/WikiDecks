/**
 * app/api/duels/allowance/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/duels/allowance` — read-only view of today's duel allowance.
 *
 * No write: viewing the allowance must never consume it. The match route is
 * the only writer (`consumeDuelAllowance`).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isProTier, TIER_LIMITS } from '@/lib/pro';
import { readDuelAllowance } from '@/lib/server/duels';

export const runtime = 'nodejs';
/** Personal data: never cache. */
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { subscriptionTier: true, subscriptionExpiresAt: true },
    });
    if (!user) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }

    const pro = isProTier(user.subscriptionTier, user.subscriptionExpiresAt);
    const limit = pro ? TIER_LIMITS.PRO.dailyDuels : TIER_LIMITS.FREE.dailyDuels;
    const allowance = await readDuelAllowance(userId, limit);
    return NextResponse.json({ ...allowance, resetsAt: allowance.resetsAt.toISOString(), pro });
  } catch (error) {
    console.error('[duels/allowance] failed:', error);
    return NextResponse.json({ error: 'Could not read duel allowance.' }, { status: 500 });
  }
}
