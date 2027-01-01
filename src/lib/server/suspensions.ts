/**
 * lib/server/suspensions.ts
 * ---------------------------------------------------------------------------
 * Suspending an account and giving it back.
 *
 * A suspended player cannot sign in, and their open sessions stop within
 * seconds (`suspended-now.ts`, checked in `lib/auth.ts`). What they had under
 * way is settled so nobody waits for them:
 *
 * - **Auctions:** listings without a bid are withdrawn and the card goes back
 *   to their collection. Listings with bids, and their own leading bids, run to
 *   the end, because other players' coins are in them; their automatic bidding
 *   stops.
 * - **Trades and challenges** still waiting for an answer are cancelled.
 * - **Battles** under way are forfeited: the opponent wins. A group battle goes
 *   on with another host.
 * - **Guild:** they stay a member. Only a suspension without an end date hands
 *   the lead to the longest-standing member.
 *
 * Cards, WikiCoins and PRO are never touched, so lifting a suspension gives the
 * account back as it was.
 */

import 'server-only';

import { prisma } from '@/lib/prisma';
import { SELLER } from '@/lib/legal';
import {
  isSuspended,
  suspensionCode,
  suspensionEnd,
  suspensionMessage,
  type ReportReason,
  type SuspensionLength,
} from '@/lib/moderation';
import { getAppUrl } from '@/lib/app-url';
import { TRADE_CANCELLED, TRADE_PENDING } from '@/lib/trades';
import { brandedEmail } from '@/lib/email-document';
import { cancelListing } from './auctions';
import { afterResponse } from './after-response';
import { sendEmail } from './email';
import { handOverGuilds } from './guilds';
import { isModerator } from './moderators';
import { forgetSuspended } from './suspended-now';
import { retryOnConflict } from './transaction-errors';
import { sendWebPush } from './web-push';
import { forfeitLiveBattles, handOverParties } from './wiki-battles';

export type SuspendResult = 'ok' | 'not_found' | 'protected';

export async function suspendPlayer(input: {
  userId: string;
  moderatorId: string;
  reason: ReportReason;
  length: SuspensionLength;
}): Promise<SuspendResult> {
  const { userId, moderatorId, reason, length } = input;
  const now = new Date();
  const until = suspensionEnd(length, now);

  const player = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      username: true,
      email: true,
      emailVerifiedAt: true,
      isBot: true,
      isHouse: true,
    },
  });
  if (!player) return 'not_found';
  if (userId === moderatorId || player.isBot || player.isHouse || isModerator(player)) {
    return 'protected';
  }

  await retryOnConflict(() =>
    prisma.$transaction(
      async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: { suspendedAt: now, suspendedUntil: until, suspensionReason: reason },
        });
        await tx.moderationAction.create({
          data: { userId, moderatorId, action: 'suspend', reason, until },
        });
        await tx.report.updateMany({
          where: { reportedId: userId, closedAt: null },
          data: { closedAt: now, outcome: 'suspended' },
        });
        await tx.trade.updateMany({
          where: { status: TRADE_PENDING, OR: [{ senderId: userId }, { receiverId: userId }] },
          data: { status: TRADE_CANCELLED, resolvedAt: now },
        });
        await tx.wikiBattle.updateMany({
          where: { status: 'pending', OR: [{ challengerId: userId }, { opponentId: userId }] },
          data: { status: 'cancelled' },
        });
        await tx.auction.updateMany({
          where: { status: 'ACTIVE', proxyBidderId: userId },
          data: { proxyBidderId: null, proxyCeiling: null },
        });
        await tx.guildInvitation.deleteMany({
          where: { OR: [{ inviterId: userId }, { inviteeId: userId }] },
        });
        await tx.webPushSubscription.deleteMany({ where: { userId } });
        await handOverParties(tx, userId);
        if (!until) await handOverGuilds(tx, userId);
      },
      { isolationLevel: 'Serializable', timeout: 20_000 },
    ),
  );
  forgetSuspended();

  // The account is already closed: a failure below leaves a battle or a listing
  // to end by its own clock, never the suspension half done.
  await withdrawListings(userId);
  await afterResponse('suspensions/battles', async () => {
    const winners = await forfeitLiveBattles(userId);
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
  });
  await afterResponse('suspensions/email', () =>
    sendSuspensionEmail(player, { suspendedUntil: until, suspensionReason: reason }),
  );
  return 'ok';
}

async function withdrawListings(userId: string): Promise<void> {
  const listings = await prisma.auction.findMany({
    where: { sellerId: userId, status: 'ACTIVE', currentBid: 0 },
    select: { id: true },
  });
  for (const { id } of listings) {
    try {
      // A bid that lands first wins: the listing then runs to its end.
      await cancelListing(id, userId);
    } catch (error) {
      console.error('[suspensions] listing not withdrawn:', error);
    }
  }
}

/** What happened, why, until when and how to answer: the player cannot sign in to read it. */
async function sendSuspensionEmail(
  player: { username: string; email: string },
  suspension: { suspendedUntil: Date | null; suspensionReason: string },
): Promise<void> {
  const link = `${getAppUrl()}/legal/terms`;
  const heading = 'Your WikiDecks account is suspended';
  const body = `${suspensionMessage(suspensionCode(suspension), `Your account ${player.username}`)} You keep your cards and WikiCoins.`;
  const answer = `If you think this is a mistake, write to ${SELLER.contactEmail} and we will look at it again.`;
  await sendEmail({
    to: player.email,
    subject: 'Your WikiDecks account is suspended',
    text: `${heading}\n\n${body}\n\n${answer}\n\nThe rules: ${link}`,
    html: brandedEmail({
      appUrl: new URL(link).origin,
      heading,
      body: `${body} ${answer}`,
      cta: 'Read the rules',
      link,
      smallPrint: "We're writing because this affects your WikiDecks account.",
    }),
  });
}

export async function liftSuspension(
  userId: string,
  moderatorId: string,
): Promise<'ok' | 'not_suspended'> {
  const player = await prisma.user.findUnique({
    where: { id: userId },
    select: { suspendedAt: true, suspendedUntil: true },
  });
  if (!player || !isSuspended(player)) return 'not_suspended';
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { suspendedAt: null, suspendedUntil: null, suspensionReason: null },
    }),
    prisma.moderationAction.create({ data: { userId, moderatorId, action: 'lift' } }),
  ]);
  forgetSuspended();
  return 'ok';
}
