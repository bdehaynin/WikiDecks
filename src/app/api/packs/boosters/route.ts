/**
 * app/api/packs/boosters/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/packs/boosters` — read-only view of the free-booster stockpile.
 *
 * Reconciles purely in memory (no write): spending is the only operation
 * that persists, inside `POST /api/packs/open-free`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { BOOSTER_CAP, computeBoosters } from '@/lib/boosters';
import { limitsForUser } from '@/lib/pro';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  try {
    const holder = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        freeBoosters: true,
        lastBoosterRefillAt: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
      },
    });
    if (!holder) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }
    const refillMs = limitsForUser(holder).freePackCooldownMs;
    const state = computeBoosters(
      holder.freeBoosters,
      holder.lastBoosterRefillAt,
      Date.now(),
      refillMs,
    );
    return NextResponse.json({
      boosters: state.available,
      cap: BOOSTER_CAP,
      refillMinutes: refillMs / 60_000,
      nextRefillAt: new Date(Date.now() + state.nextRefillInMs).toISOString(),
    });
  } catch (error) {
    console.error('[packs/boosters] failed:', error);
    return NextResponse.json({ error: 'Could not read the stockpile.' }, { status: 500 });
  }
}
