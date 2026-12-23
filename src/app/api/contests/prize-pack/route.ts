/**
 * app/api/contests/prize-pack/route.ts
 * ---------------------------------------------------------------------------
 * The weekly contest winner's free PRO pack.
 *
 * `GET` lists the prize packs the player still has to open (one per week
 * won). `POST { resultId }` opens one: 15 cards with the Encyclopedic Vault
 * odds, the same draw as the daily PRO pack, for any player, PRO or not.
 *
 * The pack is claimed and the cards granted in one transaction, guarded on
 * `proPackOpenedAt IS NULL`, so a double tap can never open it twice. Cards
 * are dated inside the week they were won in, so they never score in the
 * contest running when the pack is opened.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import type { ContestPrizePack } from '@/lib/api-client';
import { contestThemeForWeek } from '@/lib/contests';
import { getPack, type PackOpening } from '@/lib/packs';
import { prisma } from '@/lib/prisma';
import { TIER_LIMITS } from '@/lib/pro';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { recordPackOpening } from '@/lib/server/guild-activity';
import { guardPackAction } from '@/lib/server/pack-action-guard';
import { markFirstPulls, planPackCopies } from '@/lib/server/pack-copies';
import { openPackFromDefinition } from '@/lib/server/pack-opener';
import { flagDiscoveries } from '@/lib/server/pull-discoveries';
import { timedRoute } from '@/lib/server/request-timing';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PACK_SIZE = TIER_LIMITS.PRO.proDailyPackSize;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function weekStartMs(weekKey: string): number {
  return Date.parse(`${weekKey}T00:00:00.000Z`);
}

function toPrizePack(row: { id: string; weekKey: string; rank: number }): ContestPrizePack {
  return {
    resultId: row.id,
    weekKey: row.weekKey,
    themeName: contestThemeForWeek(weekStartMs(row.weekKey)).name,
    rank: row.rank,
  };
}

/** The prize packs waiting to be opened, oldest first. */
export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ packs: [] });
  const rows = await prisma.contestResult.findMany({
    where: { userId, proPack: true, proPackOpenedAt: null },
    select: { id: true, weekKey: true, rank: true },
    orderBy: { weekKey: 'asc' },
    take: 10,
  });
  return NextResponse.json({ packs: rows.map(toPrizePack) });
}

export const POST = timedRoute('pack.contest-prize', async (request, timer) => {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Sign in to open your prize pack.' }, { status: 401 });
  }

  let body: { resultId?: unknown; turnstileToken?: unknown } = {};
  try {
    body = await readBody(request);
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || typeof body.resultId !== 'string') {
    return NextResponse.json({ error: 'Which prize pack should be opened?' }, { status: 400 });
  }
  const resultId = body.resultId;

  try {
    const prize = await prisma.contestResult.findFirst({
      where: { id: resultId, userId, proPack: true },
      select: { id: true, weekKey: true, proPackOpenedAt: true },
    });
    if (!prize) {
      return NextResponse.json({ error: 'This prize pack was not found.' }, { status: 404 });
    }
    if (prize.proPackOpenedAt) {
      return NextResponse.json(
        { error: 'You already opened this prize pack.', code: 'ALREADY_OPENED' },
        { status: 409 },
      );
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
      { ...vault, id: 'contest-pro', name: 'Contest PRO Pack', cardCount: PACK_SIZE },
      randomUUID(),
    );
    // Never use up the prize on a short or failed draw.
    if (draw.source !== 'database' || draw.cards.length !== PACK_SIZE) {
      return NextResponse.json(
        { error: 'Your prize pack cannot be opened right now. Please try again in a moment.' },
        { status: 503 },
      );
    }
    const flagged = await flagDiscoveries(userId, draw.cards);
    const copyPlan = planPackCopies(userId, flagged, draw.variants);
    // Dated inside the week it was won in, so the prize never scores in a
    // later contest.
    const acquiredAt = new Date(weekStartMs(prize.weekKey) + WEEK_MS - 1);
    timer.mark('draw');

    const opened = await prisma.$transaction(async (tx) => {
      const claimed = await tx.contestResult.updateMany({
        where: { id: prize.id, userId, proPack: true, proPackOpenedAt: null },
        data: {
          proPackOpenedAt: new Date(),
          prizeCardIds: copyPlan.cards.map((card) => card.id),
        },
      });
      if (claimed.count === 0) return false;
      await recordPackOpening(tx, userId);
      await markFirstPulls(tx, userId, draw.cards);
      await tx.userCard.createMany({
        data: copyPlan.data.map((copy) => ({ ...copy, acquiredAt })),
      });
      return true;
    });
    if (!opened) {
      return NextResponse.json(
        { error: 'You already opened this prize pack.', code: 'ALREADY_OPENED' },
        { status: 409 },
      );
    }

    const opening: PackOpening = { ...draw, cards: copyPlan.cards };
    return NextResponse.json(
      { opening, granted: copyPlan.cards.length, duplicates: 0 },
      { status: 201 },
    );
  } catch (error) {
    console.error('[contests/prize-pack] failed:', error);
    return NextResponse.json({ error: 'Could not open your prize pack.' }, { status: 500 });
  }
});
