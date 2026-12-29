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

import type { Prisma } from '@/generated/prisma/client';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isProTier } from '@/lib/pro';
import { getStripe } from '@/lib/stripe';
import { stripeErrorSummary } from '@/lib/stripe-error-summary';
import { isModerator } from '@/lib/server/moderators';
import { settleDueAuctions } from '@/lib/server/auctions';
import { keepReachedChests } from '@/lib/server/guild-chest';
import { retryOnConflict } from '@/lib/server/transaction-errors';
import { forfeitLiveBattles, handOverParties } from '@/lib/server/wiki-battles';
import { readBody } from '@/lib/server/read-body';
import { sendWebPush } from '@/lib/server/web-push';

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
        stripeSubscriptionId: true,
      },
    });
    if (!user) return fail('Account no longer exists.', 401);
    const isPro = isProTier(user.subscriptionTier, user.subscriptionExpiresAt);
    const hasSubscription = user.stripeSubscriptionId !== null;
    return NextResponse.json({
      username: user.username,
      usernameChangedAt: user.usernameChangedAt?.toISOString() ?? null,
      email: user.email,
      emailVerified: user.emailVerifiedAt !== null,
      memberSince: user.createdAt.toISOString(),
      tier: user.subscriptionTier,
      isPro,
      hasSubscription,
      ...(isModerator(user) ? { isModerator: true } : {}),
      giftedProUntil:
        isPro && !hasSubscription ? (user.subscriptionExpiresAt?.toISOString() ?? null) : null,
    });
  } catch (error) {
    console.error('[account] read failed:', error);
    return fail('Could not read the account.', 500);
  }
}

/** What keeps a player from deleting their account, if anything. */
async function commitment(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<'selling_with_bids' | 'highest_bidder' | null> {
  const sellingWithBids = await tx.auction.findFirst({
    where: { sellerId: userId, status: 'ACTIVE', currentBid: { gt: 0 } },
    select: { id: true },
  });
  if (sellingWithBids) return 'selling_with_bids';

  const biddingElsewhere = await tx.auction.findFirst({
    where: { highestBidderId: userId, status: 'ACTIVE' },
    select: { id: true },
  });
  return biddingElsewhere ? 'highest_bidder' : null;
}

/** Closes this player's lots and bids whose time is up, so they hold nothing back. */
async function settleOwnDueAuctions(userId: string): Promise<void> {
  const now = new Date();
  const due = await prisma.auction.findMany({
    where: {
      status: 'ACTIVE',
      expiresAt: { lte: now },
      OR: [{ sellerId: userId }, { highestBidderId: userId }],
    },
    select: { id: true },
    take: 50,
  });
  for (const { id } of due) await settleDueAuctions(now, id);
}

async function deleteUnlessCommitted(
  tx: Prisma.TransactionClient,
  userId: string,
  username: string,
): Promise<'deleted' | 'selling_with_bids' | 'highest_bidder'> {
  const blocked = await commitment(tx, userId);
  if (blocked) return blocked;

  // A guild belongs to its leader's account row, so deleting the leader
  // would delete the guild for everyone in it. Hand it to the player who
  // has been in it longest first; a guild with no other player ends with
  // the account, as it does when its last player leaves.
  const ledGuilds = await tx.guild.findMany({
    where: { leaderId: userId },
    select: { id: true },
  });
  for (const guild of ledGuilds) {
    const heir = await tx.guildMember.findFirst({
      where: { guildId: guild.id, userId: { not: userId }, user: { isBot: false } },
      orderBy: { joinedAt: 'asc' },
      select: { userId: true },
    });
    if (!heir) continue;
    await tx.guildMember.update({ where: { userId: heir.userId }, data: { role: 'LEADER' } });
    await tx.guild.update({ where: { id: guild.id }, data: { leaderId: heir.userId } });
  }

  // The chests a guild already won stay won without this member's share.
  const membership = await tx.guildMember.findUnique({
    where: { userId },
    select: { guildId: true },
  });
  if (membership) await keepReachedChests(tx, membership.guildId);

  await handOverParties(tx, userId);
  // Cards keep the nickname of whoever pulled them first (said in Settings and the privacy page).
  await tx.card.updateMany({
    where: { firstPulledByUserId: userId },
    data: { firstPulledByUserId: null, firstPulledByDeletedName: username },
  });
  await tx.user.delete({ where: { id: userId } });
  return 'deleted';
}

/**
 * Whether Stripe will charge for this subscription again. PRO that was only
 * ever a gift has none, and a cancelled one just runs to the end of its paid
 * period: neither may keep a player from deleting their account.
 */
async function billsAgain(subscriptionId: string | null): Promise<boolean | 'unknown'> {
  if (!subscriptionId) return false;
  try {
    const subscription = await getStripe().subscriptions.retrieve(subscriptionId);
    const ended = ['canceled', 'incomplete_expired'].includes(subscription.status);
    return !ended && !subscription.cancel_at_period_end && !subscription.cancel_at;
  } catch (error) {
    // Stripe does not know it (made with test keys, for example): nothing will be charged.
    if ((error as { code?: unknown } | null)?.code === 'resource_missing') return false;
    console.error('[account] subscription check failed:', stripeErrorSummary(error));
    return 'unknown';
  }
}

/** Closes payment pages left open in another tab: paid later, they would buy nothing. */
async function expireOpenCheckouts(customerId: string | null): Promise<void> {
  if (!customerId) return;
  try {
    const stripe = getStripe();
    const open = await stripe.checkout.sessions.list({
      customer: customerId,
      status: 'open',
      limit: 100,
    });
    await Promise.allSettled(open.data.map(({ id }) => stripe.checkout.sessions.expire(id)));
  } catch (error) {
    console.error('[account] open checkouts not closed:', stripeErrorSummary(error));
  }
}

export async function DELETE(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to delete your account.', 401);
  }

  let body: { confirm?: unknown };
  try {
    body = (await readBody(request)) as { confirm?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        username: true,
        stripeSubscriptionId: true,
        stripeCustomerId: true,
      },
    });
    if (!user) return fail('Account no longer exists.', 401);

    if (typeof body.confirm !== 'string' || body.confirm !== user.username) {
      return fail('Type your exact username to confirm deletion.', 400, {
        code: 'CONFIRM_MISMATCH',
      });
    }

    // Whatever the tier: after a failed renewal the player is FREE while Stripe retries the card.
    const billing = await billsAgain(user.stripeSubscriptionId);
    if (billing === 'unknown') {
      return fail('We could not check your subscription. Try again in a few minutes.', 503);
    }
    if (billing) {
      return fail(
        'Cancel your PRO subscription first: open Manage subscription in Settings.',
        409,
        { code: 'ACTIVE_SUBSCRIPTION' },
      );
    }

    await settleOwnDueAuctions(userId);

    // Opponents in a running battle win by forfeit instead of losing the battle with the account.
    const winners = (await commitment(prisma, userId)) ? [] : await forfeitLiveBattles(userId);
    await Promise.allSettled(
      winners.map((winner) =>
        sendWebPush(winner, {
          title: 'You won a battle',
          body: 'Your opponent left the game, so the win is yours.',
          url: '/battle',
          tag: 'battle-opponent-left',
        }),
      ),
    );

    // One transaction from the first check to the delete: a bid landing in
    // between would otherwise be erased with the account, coins included.
    const outcome = await retryOnConflict(() =>
      prisma.$transaction((tx) => deleteUnlessCommitted(tx, userId, user.username), {
        isolationLevel: 'Serializable',
        // Thousands of cards, bids and trades go with a big account.
        timeout: 30_000,
      }),
    );
    if (outcome === 'selling_with_bids') {
      return fail(
        'You have an active auction with bids on it. Wait for it to end before deleting your account.',
        409,
        { code: 'ACTIVE_AUCTION_WITH_BIDS' },
      );
    }
    if (outcome === 'highest_bidder') {
      return fail(
        'You are the highest bidder on an active auction. Wait for it to end, or for someone to outbid you, before deleting your account.',
        409,
        { code: 'ACTIVE_BID' },
      );
    }
    await expireOpenCheckouts(user.stripeCustomerId);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    // Confirmed in two tabs at once: the other one already did it.
    if ((error as { code?: unknown } | null)?.code === 'P2025')
      return NextResponse.json({ deleted: true });
    console.error('[account] delete failed:', error);
    return fail('Could not delete the account.', 500);
  }
}
