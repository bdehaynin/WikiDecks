/**
 * app/api/packs/open-free/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/open-free` - spend one stockpiled standard booster.
 *
 * Stockpile: 1 pack accrues per period up to a cap of 10 - every 10 minutes
 * for standard players, every 3 minutes for PRO (`TIER_LIMITS`) - reconciled
 * from `lastPackRefillAt` on every call (see `lib/boosters.ts`) - no cron
 * needed. The spend runs as optimistic concurrency on the stored counter:
 * the update only lands when the counter still holds the value the
 * reconciliation read, so two concurrent opens cannot spend the same pack;
 * the loser recomputes once and otherwise hears 429.
 *
 * Body: optional `{ "turnstileToken": "…" }`. A shared per-user limiter
 * allows normal play and requests a Turnstile step-up only after a burst.
 * Each opening mints 5 cards on the configured rarity rates with a guaranteed
 * Uncommon-or-better floor; an account's very first pack has a Super Rare-or-better floor.
 *
 * The path keeps its legacy name (`open-free`) for API stability; the
 * display name is Standard Booster everywhere players read it.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { timedRoute } from '@/lib/server/request-timing';

import { getCurrentUserId } from '@/lib/auth/session';
import { recordPackOpening } from '@/lib/server/guild-activity';
import { prisma } from '@/lib/prisma';
import { markFirstPulls, planPackCopies } from '@/lib/server/pack-copies';
import { flagDiscoveries } from '@/lib/server/pull-discoveries';
import { computeBoosters } from '@/lib/boosters';
import { COUNT_OPENED_PACK, packsUntilUnlock } from '@/lib/pack-unlock';
import { FIRST_PACK_GUARANTEED_MINIMUM } from '@/lib/packs';
import { limitsForUser } from '@/lib/pro';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { openStandardBooster } from '@/lib/server/pack-opener';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';
import { steadyTransaction } from '@/lib/server/steady-transaction';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export const POST = timedRoute('pack.open-free', async (request, timer) => {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to open a standard booster.', 401);
  }

  let body: { turnstileToken?: unknown };
  try {
    body = (await readBody(request)) as { turnstileToken?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const now = Date.now();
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
  if (!holder) return fail('Account no longer exists.', 401);

  // PRO accrues a pack every 3 minutes, FREE every 10 (TIER_LIMITS).
  const refillMs = limitsForUser(holder).freePackCooldownMs;
  const reconciled = computeBoosters(holder.freeBoosters, holder.lastPackRefillAt, now, refillMs);
  if (reconciled.available < 1) {
    const minutes = Math.round(refillMs / 60_000);
    return fail(`No packs left. The next one comes within ${minutes} minutes.`, 429, {
      code: 'NO_BOOSTERS',
      boosters: 0,
      nextRefillAt: new Date(now + reconciled.nextRefillInMs).toISOString(),
    });
  }

  const guard = await guardPackAction({
    userId,
    token: typeof body.turnstileToken === 'string' ? body.turnstileToken : null,
    ip: clientIpFromHeaders(request.headers),
  });
  if (!guard.allowed) return fail(guard.message, guard.status, { code: guard.code });
  timer.mark('guard');

  // Draw first (read-only), then spend + grant atomically.
  // Two first openings at once cannot both win: the spend below lets one through.
  const opening = await openStandardBooster(
    randomUUID(),
    holder.packsOpened === 0 ? FIRST_PACK_GUARANTEED_MINIMUM : undefined,
  );
  if (opening.source !== 'database' || opening.cards.length === 0) {
    return fail('No cards are available right now. Nothing was spent. Try again in a moment.', 503);
  }

  const flagged = await flagDiscoveries(userId, opening.cards);
  const copyPlan = planPackCopies(userId, flagged, opening.variants);
  timer.mark('draw');
  const result = await steadyTransaction(
    async (tx) => {
      // Optimistic concurrency: only spend when the counter AND the refill
      // stamp are exactly what the reconciliation above read. Matching the
      // counter alone is not enough: when a refill tick lands, a concurrent
      // open can write back the same count (old + 1 - 1) with a new stamp,
      // and the second update would still match and hand out a free pack.
      const spent = await tx.user.updateMany({
        where: {
          id: userId,
          freeBoosters: holder.freeBoosters,
          lastPackRefillAt: holder.lastPackRefillAt,
        },
        data: {
          freeBoosters: reconciled.available - 1,
          lastPackRefillAt: reconciled.lastRefillAt,
          ...COUNT_OPENED_PACK,
        },
      });
      if (spent.count === 0) return { kind: 'conflict' as const };

      await markFirstPulls(tx, userId, opening.cards);
      const granted = await tx.userCard.createMany({ data: copyPlan.data });
      await recordPackOpening(tx, userId);
      return { kind: 'ok' as const, grantedCount: granted.count };
    },
    // In a sudden crowd Prisma's default 5 s ran out and the player got an error.
    { timeout: 15_000 },
  );

  if (result.kind === 'conflict') {
    // No retry of the spend itself: the winner already consumed the pack, so
    // re-reading fresh state can only confirm emptiness. Report it as empty
    // (with the live count and next refill) rather than an error.
    const fresh = await prisma.user.findUnique({
      where: { id: userId },
      select: { freeBoosters: true, lastPackRefillAt: true },
    });
    const state = computeBoosters(
      fresh?.freeBoosters ?? 0,
      fresh?.lastPackRefillAt ?? null,
      Date.now(),
      refillMs,
    );
    return fail('That pack was just spent elsewhere. Try again.', 429, {
      code: 'NO_BOOSTERS',
      boosters: state.available,
      nextRefillAt: new Date(Date.now() + state.nextRefillInMs).toISOString(),
    });
  }

  await notePlayed(userId);

  const remaining = reconciled.available - 1;
  // Re-derive the clock from the persisted state: at cap the anchor parks at
  // spend time, otherwise the leftover fraction carries forward.
  const after = computeBoosters(remaining, reconciled.lastRefillAt, Date.now(), refillMs);
  return NextResponse.json(
    {
      opening: { ...opening, cards: copyPlan.cards },
      granted: result.grantedCount,
      duplicates: opening.cards.length - result.grantedCount,
      boosters: remaining,
      nextRefillAt: new Date(Date.now() + after.nextRefillInMs).toISOString(),
      packsToUnlock: packsUntilUnlock({ ...holder, packsOpened: holder.packsOpened + 1 }),
    },
    { status: 201 },
  );
});
