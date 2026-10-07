/**
 * app/api/auctions/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auctions` — list a owned card copy for sale.
 *
 * Body: `{ "userCardId": "...", "minBid": 100, "durationHours": 72 }`.
 *
 * ## The cap is the PRO perk
 *
 * FREE players may hold 5 ACTIVE listings at once, PRO players 10
 * (`TIER_LIMITS`). The count and the insert run in one transaction so a burst
 * of concurrent requests cannot overshoot the cap by more than the race
 * window — and the window is closed further by the per-copy check below.
 *
 * ## One live listing per copy
 *
 * The same `UserCard` cannot back two ACTIVE auctions: the copy check runs
 * inside the same transaction as the insert. (A stricter DB-level guarantee
 * would need a partial unique index, which Prisma cannot express — the
 * application check plus disabled buttons client-side is the pragmatic
 * substitute.)
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { limitsForUser, TIER_LIMITS } from '@/lib/pro';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_DURATION_HOURS = 72;
const MAX_DURATION_HOURS = 168; // one week
const MIN_BID = 1;

interface AuctionBody {
  userCardId?: unknown;
  minBid?: unknown;
  durationHours?: unknown;
}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json(
      { error: 'You must be signed in to list an auction.' },
      { status: 401 },
    );
  }

  let body: AuctionBody;
  try {
    body = (await request.json()) as AuctionBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const userCardId = typeof body.userCardId === 'string' ? body.userCardId : '';
  const minBid = typeof body.minBid === 'number' ? Math.floor(body.minBid) : NaN;
  const durationHours =
    typeof body.durationHours === 'number'
      ? Math.floor(body.durationHours)
      : DEFAULT_DURATION_HOURS;

  if (!userCardId) return fail('userCardId is required.', 400);
  if (!Number.isInteger(minBid) || minBid < MIN_BID) {
    return fail(`minBid must be an integer of at least ${MIN_BID} coin.`, 400);
  }
  if (!Number.isInteger(durationHours) || durationHours < 1 || durationHours > MAX_DURATION_HOURS) {
    return fail(`durationHours must be between 1 and ${MAX_DURATION_HOURS}.`, 400);
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const copy = await tx.userCard.findUnique({
        where: { id: userCardId },
        select: { id: true, userId: true },
      });
      if (!copy) return { kind: 'not_found' as const };
      if (copy.userId !== userId) return { kind: 'not_owned' as const };

      const live = await tx.auction.findFirst({
        where: { userCardId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (live) return { kind: 'already_listed' as const };

      const seller = await tx.user.findUnique({
        where: { id: userId },
        select: { subscriptionTier: true, subscriptionExpiresAt: true },
      });
      if (!seller) return { kind: 'not_found' as const };

      const cap = limitsForUser(seller).maxActiveAuctions;
      const activeCount = await tx.auction.count({
        where: { sellerId: userId, status: 'ACTIVE' },
      });
      if (activeCount >= cap) {
        return { kind: 'capped' as const, cap, activeCount };
      }

      const auction = await tx.auction.create({
        data: {
          userCardId,
          sellerId: userId,
          minBid,
          currentBid: 0,
          expiresAt: new Date(Date.now() + durationHours * 3_600_000),
        },
        select: { id: true, minBid: true, expiresAt: true, status: true },
      });
      return { kind: 'ok' as const, auction, cap };
    });

    switch (result.kind) {
      case 'not_found':
        return fail('Card copy not found.', 404);
      case 'not_owned':
        // Same shape as not_found would be ideal for privacy, but the caller
        // just named a copy id they presumably saw — 403 is clearer UX here.
        return fail('You can only auction cards you own.', 403);
      case 'already_listed':
        return fail('That copy is already listed.', 409);
      case 'capped':
        return fail(
          `Listing limit reached (${result.activeCount}/${result.cap} active). ` +
            `PRO members get ${TIER_LIMITS.PRO.maxActiveAuctions} slots.`,
          403,
          { code: 'AUCTION_LIMIT', limit: result.cap, upgradeUrl: '/pro' },
        );
      case 'ok':
        return NextResponse.json(
          { auction: result.auction, activeLimit: result.cap },
          { status: 201 },
        );
    }
  } catch (error) {
    console.error('[auctions] create failed:', error);
    return fail('Could not create the auction.', 500);
  }
}
