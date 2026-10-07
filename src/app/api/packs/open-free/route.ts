/**
 * app/api/packs/open-free/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/open-free` — spend one stockpiled free booster.
 *
 * Stockpile: 1 pack accrues per 10 minutes up to a cap of 10, reconciled
 * from `lastBoosterRefillAt` on every call (see `lib/boosters.ts`) — no cron
 * needed. The spend runs as optimistic concurrency on the stored counter:
 * the update only lands when the counter still holds the value the
 * reconciliation read, so two concurrent opens cannot spend the same pack;
 * the loser recomputes once and otherwise hears 429.
 *
 * Body: `{ "turnstileToken": "…" }`. Missing token: 400, rejected: 403 —
 * free boosters are the most farmable surface in the game, so the bot check
 * runs before any minting. Each opening mints 5 cards on the official drop
 * rates with a guaranteed Rare-or-better floor.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { computeBoosters } from '@/lib/boosters';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { openFreeBooster } from '@/lib/server/pack-opener';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to open a free booster.', 401);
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
    select: { freeBoosters: true, lastBoosterRefillAt: true },
  });
  if (!holder) return fail('Account no longer exists.', 401);

  const reconciled = computeBoosters(holder.freeBoosters, holder.lastBoosterRefillAt, now);
  if (reconciled.available < 1) {
    return fail('No free boosters stockpiled. One accrues every 10 minutes.', 429, {
      code: 'NO_BOOSTERS',
      boosters: 0,
      nextRefillAt: new Date(now + reconciled.nextRefillInMs).toISOString(),
    });
  }

  const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
  if (!turnstileToken) {
    return fail('Bot verification is required to open a free booster.', 400, {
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
  const opening = await openFreeBooster(randomUUID());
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
        lastBoosterRefillAt: reconciled.lastRefillAt,
      },
    });
    if (spent.count === 0) return { kind: 'conflict' as const };

    const granted = await tx.userCard.createMany({
      data: opening.cards.map((card) => ({ userId, cardId: card.id })),
      skipDuplicates: true,
    });
    return { kind: 'ok' as const, grantedCount: granted.count };
  });

  if (result.kind === 'conflict') {
    // No retry of the spend itself: the winner already consumed the pack, so
    // re-reading fresh state can only confirm emptiness. Report it as empty
    // (with the live count and next refill) rather than an error.
    const fresh = await prisma.user.findUnique({
      where: { id: userId },
      select: { freeBoosters: true, lastBoosterRefillAt: true },
    });
    const state = computeBoosters(fresh?.freeBoosters ?? 0, fresh?.lastBoosterRefillAt ?? null);
    return fail('That booster was just spent elsewhere. Try again.', 429, {
      code: 'NO_BOOSTERS',
      boosters: state.available,
      nextRefillAt: new Date(Date.now() + state.nextRefillInMs).toISOString(),
    });
  }

  const remaining = reconciled.available - 1;
  // Re-derive the clock from the persisted state: at cap the anchor parks at
  // spend time, otherwise the leftover fraction carries forward.
  const after = computeBoosters(remaining, reconciled.lastRefillAt, Date.now());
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
