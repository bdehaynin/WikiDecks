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
 * Body: `{ "turnstileToken": "…" }`. Missing token: 400, rejected: 403 -
 * standard boosters are the most farmable surface in the game, so the bot check
 * runs before any minting. Each opening mints 5 cards on the official drop
 * rates with a guaranteed Rare-or-better floor.
 *
 * The path keeps its legacy name (`open-free`) for API stability; the
 * display name is Standard Booster everywhere players read it.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { computeBoosters } from '@/lib/boosters';
import { limitsForUser } from '@/lib/pro';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { openStandardBooster } from '@/lib/server/pack-opener';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to open a standard booster.', 401);
  }

  let body: { turnstileToken?: unknown };
  try {
    body = (await request.json()) as { turnstileToken?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const now = Date.now();
  const holder = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      freeBoosters: true,
      lastPackRefillAt: true,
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
    return fail(`No standard boosters stockpiled. One accrues every ${minutes} minutes.`, 429, {
      code: 'NO_BOOSTERS',
      boosters: 0,
      nextRefillAt: new Date(now + reconciled.nextRefillInMs).toISOString(),
    });
  }

  const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
  if (!turnstileToken) {
    return fail('Bot verification is required to open a standard booster.', 400, {
      code: 'TURNSTILE_REQUIRED',
    });
  }
  const turnstile = await verifyTurnstileToken(
    turnstileToken,
    clientIpFromHeaders(request.headers),
  );
  if (!turnstile.ok) {
    return fail('Bot verification failed. Complete the challenge and try again.', 403, {
      code: 'TURNSTILE_FAILED',
    });
  }

  // Draw first (read-only), then spend + grant atomically.
  const opening = await openStandardBooster(randomUUID());
  if (opening.source !== 'database' || opening.cards.length === 0) {
    return fail('The card catalogue is empty. Run `npm run db:seed` first.', 503);
  }

  const result = await prisma.$transaction(async (tx) => {
    // Optimistic concurrency: only spend when the counter is exactly what
    // the reconciliation above read. A concurrent open wins the race and
    // this update lands on zero rows instead of double-spending.
    const spent = await tx.user.updateMany({
      where: { id: userId, freeBoosters: holder.freeBoosters },
      data: {
        freeBoosters: reconciled.available - 1,
        lastPackRefillAt: reconciled.lastRefillAt,
      },
    });
    if (spent.count === 0) return { kind: 'conflict' as const };

    const granted = await tx.userCard.createMany({
      data: opening.cards.map((card, index) => {
        const variant = opening.variants[index] ?? { isFullArt: false, isShiny: false };
        return {
          userId,
          cardId: card.id,
          isFullArt: variant.isFullArt,
          isShiny: variant.isShiny,
        };
      }),
    });
    return { kind: 'ok' as const, grantedCount: granted.count };
  });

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
    return fail('That booster was just spent elsewhere. Try again.', 429, {
      code: 'NO_BOOSTERS',
      boosters: state.available,
      nextRefillAt: new Date(Date.now() + state.nextRefillInMs).toISOString(),
    });
  }

  const remaining = reconciled.available - 1;
  // Re-derive the clock from the persisted state: at cap the anchor parks at
  // spend time, otherwise the leftover fraction carries forward.
  const after = computeBoosters(remaining, reconciled.lastRefillAt, Date.now(), refillMs);
  return NextResponse.json(
    {
      opening,
      granted: result.grantedCount,
      duplicates: opening.cards.length - result.grantedCount,
      boosters: remaining,
      nextRefillAt: new Date(Date.now() + after.nextRefillInMs).toISOString(),
    },
    { status: 201 },
  );
}
