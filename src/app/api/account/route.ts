/**
 * app/api/account/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/account` - the caller's settings profile (identity, tenure,
 * tier). `DELETE /api/account` - erase the account and everything it owns.
 *
 * Deletion is a single `User` row delete: every relation (collection,
 * auctions, bids, trades, friendships, messages, purchases, achievements,
 * guild memberships) cascades at the database level, and guilds the caller
 * leads dissolve with them. Stripe objects are left alone - an active PRO
 * subscription keeps billing until cancelled in the portal, which the
 * settings danger zone links before confirming.
 *
 * Two more obligations block deletion the same way the subscription does,
 * because the cascade has no way to make the counterparty whole afterwards:
 * a bid-upon auction the caller is selling (`POST /api/auctions/cancel`
 * already refuses to cancel these for the same reason - the caller cannot
 * use deletion as a side door around that rule), and an auction the caller
 * is the standing highest bidder on elsewhere (their escrowed coins have no
 * one left to refund once the `Bid` row cascades away).
 *
 * Body for DELETE: `{ "confirm": "<username>" }`. The username must match
 * exactly: a misclicked button must never erase an account.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isProTier } from '@/lib/pro';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in.', 401);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        username: true,
        usernameChangedAt: true,
        email: true,
        createdAt: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
        emailVerifiedAt: true,
      },
    });
    if (!user) return fail('Account no longer exists.', 401);
    return NextResponse.json({
      username: user.username,
      usernameChangedAt: user.usernameChangedAt?.toISOString() ?? null,
      email: user.email,
      emailVerified: user.emailVerifiedAt !== null,
      memberSince: user.createdAt.toISOString(),
      tier: user.subscriptionTier,
      isPro: isProTier(user.subscriptionTier, user.subscriptionExpiresAt),
    });
  } catch (error) {
    console.error('[account] read failed:', error);
    return fail('Could not read the account.', 500);
  }
}

export async function DELETE(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to delete your account.', 401);
  }

  let body: { confirm?: unknown };
  try {
    body = (await request.json()) as { confirm?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { username: true, subscriptionTier: true, subscriptionExpiresAt: true },
    });
    if (!user) return fail('Account no longer exists.', 401);

    if (typeof body.confirm !== 'string' || body.confirm !== user.username) {
      return fail('Type your exact username to confirm deletion.', 400, {
        code: 'CONFIRM_MISMATCH',
      });
    }

    if (isProTier(user.subscriptionTier, user.subscriptionExpiresAt)) {
      return fail(
        'Cancel your PRO subscription in the billing portal first - deletion does not stop Stripe billing.',
        409,
        { code: 'ACTIVE_SUBSCRIPTION' },
      );
    }

    const sellingWithBids = await prisma.auction.findFirst({
      where: { sellerId: userId, status: 'ACTIVE', currentBid: { gt: 0 } },
      select: { id: true },
    });
    if (sellingWithBids) {
      return fail(
        'You have an active auction with bids on it. Wait for it to end, or let the buyout close it, before deleting your account - deleting now would erase the bidders’ escrowed WikiCoins with no refund.',
        409,
        { code: 'ACTIVE_AUCTION_WITH_BIDS' },
      );
    }

    const biddingElsewhere = await prisma.auction.findFirst({
      where: { highestBidderId: userId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (biddingElsewhere) {
      return fail(
        'You are the highest bidder on an active auction. Wait for it to resolve, or get outbid, before deleting your account - deleting now would erase your escrowed WikiCoins with no refund.',
        409,
        { code: 'ACTIVE_BID' },
      );
    }

    // A guild belongs to its leader's account row, so deleting the leader
    // would delete the guild for everyone in it. Hand it to the player who
    // has been in it longest first; a guild with no other player ends with
    // the account, as it does when its last player leaves.
    const ledGuilds = await prisma.guild.findMany({
      where: { leaderId: userId },
      select: { id: true },
    });
    for (const guild of ledGuilds) {
      const heir = await prisma.guildMember.findFirst({
        where: { guildId: guild.id, userId: { not: userId }, user: { isBot: false } },
        orderBy: { joinedAt: 'asc' },
        select: { userId: true },
      });
      if (!heir) continue;
      await prisma.$transaction([
        prisma.guildMember.update({ where: { userId: heir.userId }, data: { role: 'LEADER' } }),
        prisma.guild.update({ where: { id: guild.id }, data: { leaderId: heir.userId } }),
      ]);
    }

    await prisma.user.delete({ where: { id: userId } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error('[account] delete failed:', error);
    return fail('Could not delete the account.', 500);
  }
}
