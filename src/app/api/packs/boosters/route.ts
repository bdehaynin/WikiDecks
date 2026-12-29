/**
 * app/api/packs/boosters/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/packs/boosters` - read-only view of the free-booster stockpile,
 * and how many packs a new player still opens before the others appear.
 *
 * Reconciles in memory (no write) with one exception: when the stored
 * anchor is missing or unusable (legacy rows from before the stockpile, or
 * clock-skewed future stamps), the reconciled anchor is persisted
 * best-effort. Without that write the clock would float on every read and
 * the timer would visibly reset on each reload instead of accruing - the
 * anchor has to exist for elapsed time to mean anything. Spending (in
 * `POST /api/packs/open-free`) still owns every other write.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { BOOSTER_CAP, computeBoosters } from '@/lib/boosters';
import { packsUntilUnlock } from '@/lib/pack-unlock';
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
        lastPackRefillAt: true,
        packsOpened: true,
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
      holder.lastPackRefillAt,
      Date.now(),
      refillMs,
    );
    // Anchor a clock that has none: legacy and never-opened rows carry a
    // null (or unusable) stamp, and without a persisted anchor every read
    // re-derives "now" - the countdown resets on each reload and 0/10 can
    // never accrue. Best-effort: the read succeeds even if this fails.
    const storedAnchor =
      holder.lastPackRefillAt == null ? NaN : new Date(holder.lastPackRefillAt).getTime();
    if (holder.lastPackRefillAt == null) {
      // Never reconciled: persist the full stockpile together with its
      // anchor, so later reads accrue from a stocked state instead of the
      // stored legacy count. Guarded on the null stamp so a concurrent
      // spend (which always writes one) is never overwritten.
      await prisma.user
        .updateMany({
          where: { id: userId, lastPackRefillAt: null },
          data: { freeBoosters: state.available, lastPackRefillAt: state.lastRefillAt },
        })
        .catch(() => undefined);
    } else if (!Number.isFinite(storedAnchor) || storedAnchor > Date.now()) {
      await prisma.user
        .update({
          where: { id: userId },
          data: { lastPackRefillAt: state.lastRefillAt },
        })
        .catch(() => undefined);
    }
    return NextResponse.json({
      boosters: state.available,
      cap: BOOSTER_CAP,
      refillMinutes: refillMs / 60_000,
      nextRefillAt: new Date(Date.now() + state.nextRefillInMs).toISOString(),
      packsToUnlock: packsUntilUnlock(holder),
    });
  } catch (error) {
    console.error('[packs/boosters] failed:', error);
    return NextResponse.json({ error: 'Could not read the stockpile.' }, { status: 500 });
  }
}
