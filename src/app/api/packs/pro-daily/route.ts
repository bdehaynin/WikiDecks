/**
 * app/api/packs/pro-daily/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/pro-daily` - the daily PRO pack: 15 cards with boosted
 * rarity odds,
 * claimable once every 24 hours by players with a live PRO subscription. The same
 * pack also comes with each Booster Recharge (`User.proPackCredits`), and those open
 * here too, with or without PRO. The daily one goes first: it comes back tomorrow.
 *
 * ## Gating
 *
 * Lapsed subscriptions do not pass: `isProTier` requires a live period, so a
 * player whose PRO expired yesterday gets a 403 with an upgrade hint, not
 * cards (unless a recharge left them a pack). The 24-hour window is enforced with the same atomic-guard pattern as
 * the free-pack cooldown - check and timestamp update in one statement.
 *
 * ## The draw
 *
 * One 15-slot draw uses the Encyclopedic Vault rarity weights. Duplicate
 * articles remain distinct owned copies, just as in standard/paid packs.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { timedRoute } from '@/lib/server/request-timing';

import { getCurrentUserId } from '@/lib/auth/session';
import { recordPackOpening } from '@/lib/server/guild-activity';
import { prisma } from '@/lib/prisma';
import { markFirstPulls, planPackCopies } from '@/lib/server/pack-copies';
import { COUNT_OPENED_PACK } from '@/lib/pack-unlock';
import { flagDiscoveries } from '@/lib/server/pull-discoveries';
import { isProTier, PRO_DAILY_WINDOW_MS, TIER_LIMITS } from '@/lib/pro';
import { getPack, type PackOpening } from '@/lib/packs';
import { openPackFromDefinition } from '@/lib/server/pack-opener';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { readBody } from '@/lib/server/read-body';
import { notePlayed } from '@/lib/server/note-played';
import { steadyTransaction } from '@/lib/server/steady-transaction';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PACK_SIZE = TIER_LIMITS.PRO.proDailyPackSize;

/** Read-only claim state, so returning to the carousel preserves the cooldown. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json({ error: 'Sign in to view your daily pack.' }, { status: 401 });
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { subscriptionTier: true, subscriptionExpiresAt: true, dailyProPackClaimedAt: true },
  });
  if (!user || !isProTier(user.subscriptionTier, user.subscriptionExpiresAt)) {
    return NextResponse.json({ error: 'An active PRO membership is required.' }, { status: 403 });
  }
  const next = user.dailyProPackClaimedAt
    ? user.dailyProPackClaimedAt.getTime() + PRO_DAILY_WINDOW_MS
    : 0;
  return NextResponse.json({
    nextClaimAt: next > Date.now() ? new Date(next).toISOString() : null,
  });
}

export const POST = timedRoute('pack.pro-daily', async (request, timer) => {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to claim the daily PRO pack.' },
      { status: 401 },
    );
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        subscriptionTier: true,
        subscriptionExpiresAt: true,
        dailyProPackClaimedAt: true,
        proPackCredits: true,
      },
    });
    if (!user) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }

    const isPro = isProTier(user.subscriptionTier, user.subscriptionExpiresAt);
    const hasCredit = user.proPackCredits > 0;
    if (!isPro && !hasCredit) {
      return NextResponse.json(
        {
          error: 'The daily pack is a WikiDecks PRO perk.',
          code: 'PRO_REQUIRED',
          upgradeUrl: '/pro',
        },
        { status: 403 },
      );
    }

    const cutoff = new Date(Date.now() - PRO_DAILY_WINDOW_MS);
    const lastClaim = user.dailyProPackClaimedAt?.getTime() ?? 0;
    const dailyDue = isPro && lastClaim <= cutoff.getTime();
    if (!dailyDue && !hasCredit) {
      return NextResponse.json(
        {
          error: 'Daily PRO pack already claimed. Come back tomorrow.',
          code: 'COOLDOWN',
          nextClaimAt: new Date(lastClaim + PRO_DAILY_WINDOW_MS).toISOString(),
        },
        { status: 429 },
      );
    }

    let body: { turnstileToken?: unknown } = {};
    try {
      body = await readBody(request);
    } catch {
      return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Request body must be an object.' }, { status: 400 });
    }
    const guard = await guardPackAction({
      userId,
      token: typeof body.turnstileToken === 'string' ? body.turnstileToken : null,
      ip: clientIpFromHeaders(request.headers),
    });
    if (!guard.allowed) {
      return NextResponse.json(
        { error: guard.message, code: guard.code },
        { status: guard.status },
      );
    }
    timer.mark('guard');
    const vault = getPack('encyclopedic-vault');
    const draw = await openPackFromDefinition(
      {
        ...vault,
        id: 'pro-daily',
        name: dailyDue ? 'Daily PRO Pack' : 'PRO Pack',
        cardCount: PACK_SIZE,
      },
      randomUUID(),
    );
    // Never consume the daily entitlement for a short/failed opening.
    if (draw.source !== 'database' || draw.cards.length !== PACK_SIZE) {
      return NextResponse.json(
        { error: 'The daily pack is temporarily unavailable. Please try again later.' },
        { status: 503 },
      );
    }
    const flagged = await flagDiscoveries(userId, draw.cards);
    const copyPlan = planPackCopies(userId, flagged, draw.variants);
    timer.mark('draw');
    const result = await steadyTransaction(async (tx) => {
      const claimed = dailyDue
        ? await tx.user.updateMany({
            where: {
              id: userId,
              subscriptionTier: 'PRO',
              AND: [
                {
                  OR: [
                    { subscriptionExpiresAt: null },
                    { subscriptionExpiresAt: { gt: new Date() } },
                  ],
                },
              ],
              OR: [{ dailyProPackClaimedAt: null }, { dailyProPackClaimedAt: { lte: cutoff } }],
            },
            data: { dailyProPackClaimedAt: new Date(), ...COUNT_OPENED_PACK },
          })
        : await tx.user.updateMany({
            where: { id: userId, proPackCredits: { gt: 0 } },
            data: { proPackCredits: { decrement: 1 }, ...COUNT_OPENED_PACK },
          });
      if (claimed.count === 0) {
        return { kind: 'cooldown' as const };
      }

      await markFirstPulls(tx, userId, draw.cards);
      const granted = await tx.userCard.createMany({ data: copyPlan.data });
      await recordPackOpening(tx, userId, 'pro');

      return { kind: 'ok' as const, grantedCount: granted.count };
    });

    if (result.kind === 'cooldown') {
      return NextResponse.json(
        {
          error: dailyDue ? 'Daily PRO pack already claimed.' : 'This PRO pack is already open.',
          code: 'COOLDOWN',
        },
        { status: 429 },
      );
    }

    await notePlayed(userId);
    const opening: PackOpening = { ...draw, cards: copyPlan.cards };
    const nextClaim = (dailyDue ? Date.now() : lastClaim) + PRO_DAILY_WINDOW_MS;

    return NextResponse.json(
      {
        opening,
        granted: result.grantedCount,
        duplicates: 0,
        nextClaimAt: isPro ? new Date(nextClaim).toISOString() : null,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[packs/pro-daily] failed:', error);
    return NextResponse.json({ error: 'Could not claim the daily PRO pack.' }, { status: 500 });
  }
});
