/**
 * app/api/notifications/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/notifications` - the header bell feed.
 *
 * Aggregates actionable events from systems that already record them:
 * outbid auctions, incoming friend requests, incoming pending trades,
 * tactical duel challenges and group-battle room invites. Guild invitations link to the guild inbox.
 * PRO gifts received in the last 30 days appear too, and weekly contest
 * prizes from the last 7 days.
 *
 * Read state is device-local (`lib/notifications.ts` compares `createdAt`
 * against a stored watermark): no table, no migration, and guests simply
 * get an empty feed.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface NotificationItem {
  id: string;
  kind:
    | 'outbid'
    | 'friend_request'
    | 'trade_offer'
    | 'duel_challenge'
    | 'room_invite'
    | 'wishlist'
    | 'sale'
    | 'guild_invite'
    | 'pro_gift'
    | 'contest_prize';
  title: string;
  detail: string;
  href: string;
  createdAt: string;
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ notifications: [] });
  }

  try {
    const [
      myBids,
      friendRequests,
      tradeOffers,
      challenges,
      invites,
      wishlistLots,
      recentSales,
      wikiChallenges,
      guildInvites,
      proGifts,
      contestPrizes,
    ] = await Promise.all([
      prisma.bid.findMany({
        where: { bidderId: userId, auction: { status: 'ACTIVE' } },
        select: {
          amount: true,
          createdAt: true,
          auction: {
            select: {
              id: true,
              currentBid: true,
              highestBidderId: true,
              expiresAt: true,
              updatedAt: true,
              userCard: { select: { card: { select: { displayTitle: true } } } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      prisma.friendship.findMany({
        where: { addresseeId: userId, status: 'PENDING' },
        select: {
          id: true,
          createdAt: true,
          requester: { select: { username: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.trade.findMany({
        where: { receiverId: userId, status: 'PENDING' },
        select: {
          id: true,
          createdAt: true,
          sender: { select: { username: true } },
          _count: { select: { offeredCards: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.tacticalDuel.findMany({
        where: { opponentId: userId, status: 'CHALLENGED' },
        select: {
          id: true,
          createdAt: true,
          challenger: { select: { username: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.roomInvite.findMany({
        where: { inviteeId: userId, status: 'PENDING' },
        select: {
          id: true,
          createdAt: true,
          inviter: { select: { username: true } },
          room: { select: { code: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      // Wanted articles currently on the block (not my own listings).
      prisma.auction.findMany({
        where: {
          status: 'ACTIVE',
          sellerId: { not: userId },
          userCard: {
            card: { profileWantedBy: { some: { userId, notify: true } } },
          },
        },
        select: {
          id: true,
          currentBid: true,
          startingBid: true,
          createdAt: true,
          userCard: { select: { card: { select: { displayTitle: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.auction.findMany({
        where: { sellerId: userId, status: { in: ['SOLD', 'COMPLETED'] } },
        select: {
          id: true,
          currentBid: true,
          updatedAt: true,
          userCard: { select: { card: { select: { displayTitle: true } } } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
      prisma.wikiBattle.findMany({
        where: { opponentId: userId, status: 'pending', expiresAt: { gt: new Date() } },
        select: { id: true, createdAt: true, challenger: { select: { username: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.guildInvitation.findMany({
        where: { inviteeId: userId },
        include: { guild: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.proGift.findMany({
        where: {
          recipientId: userId,
          reversedAt: null,
          createdAt: { gt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
        },
        select: { id: true, months: true, createdAt: true, sender: { select: { username: true } } },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.contestResult.findMany({
        where: {
          userId,
          coins: { gt: 0 },
          createdAt: { gt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
        },
        select: { id: true, rank: true, coins: true, prizeCardIds: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 2,
      }),
    ]);

    // Latest bid per auction wins; only auctions I no longer lead qualify.
    const latestByAuction = new Map<string, (typeof myBids)[number]>();
    for (const bid of myBids) {
      if (!latestByAuction.has(bid.auction.id)) latestByAuction.set(bid.auction.id, bid);
    }

    const notifications: NotificationItem[] = [];
    for (const invite of guildInvites)
      notifications.push({
        id: `guild:${invite.id}`,
        kind: 'guild_invite',
        title: `Invitation to ${invite.guild.name}`,
        detail: 'Join your friends in a guild.',
        href: '/guilds',
        createdAt: invite.createdAt.toISOString(),
      });
    for (const challenge of wikiChallenges) {
      notifications.push({
        id: `battle:${challenge.id}`,
        kind: 'duel_challenge',
        title: `Battle challenge from ${challenge.challenger.username}`,
        detail: 'Accept the challenge, then choose your three-card deck.',
        href: `/battle/${challenge.id}`,
        createdAt: challenge.createdAt.toISOString(),
      });
    }

    for (const bid of latestByAuction.values()) {
      if (bid.auction.highestBidderId === userId) continue;
      notifications.push({
        id: `outbid:${bid.auction.id}`,
        kind: 'outbid',
        title: `Outbid on ${bid.auction.userCard.card.displayTitle}`,
        detail: `Current bid: ${bid.auction.currentBid} WikiCoins. Any WikiCoins you had held for this bid were refunded automatically.`,
        href: '/auctions',
        createdAt: bid.auction.updatedAt.toISOString(),
      });
    }

    for (const request of friendRequests) {
      notifications.push({
        id: `friend:${request.id}`,
        kind: 'friend_request',
        title: `Friend request from ${request.requester.username}`,
        detail: 'Accept or decline it on the Friends page.',
        href: '/friends',
        createdAt: request.createdAt.toISOString(),
      });
    }

    for (const trade of tradeOffers) {
      notifications.push({
        id: `trade:${trade.id}`,
        kind: 'trade_offer',
        title: `Trade offer from ${trade.sender.username}`,
        detail: `${trade._count.offeredCards} card${trade._count.offeredCards === 1 ? '' : 's'} in this offer.`,
        href: '/trades',
        createdAt: trade.createdAt.toISOString(),
      });
    }

    for (const challenge of challenges) {
      notifications.push({
        id: `duel:${challenge.id}`,
        kind: 'duel_challenge',
        title: `Duel challenge from ${challenge.challenger.username}`,
        detail: 'Choose three cards to accept this challenge.',
        href: '/duels',
        createdAt: challenge.createdAt.toISOString(),
      });
    }

    for (const invite of invites) {
      notifications.push({
        id: `room:${invite.id}`,
        kind: 'room_invite',
        title: `Battle room invite from ${invite.inviter.username}`,
        detail: `Lobby ${invite.room.code} is waiting for a seat.`,
        href: '/duels',
        createdAt: invite.createdAt.toISOString(),
      });
    }

    for (const lot of wishlistLots) {
      const standing = lot.currentBid > 0 ? lot.currentBid : lot.startingBid;
      notifications.push({
        id: `wishlist:${lot.id}`,
        kind: 'wishlist',
        title: `Wishlist card listed: ${lot.userCard.card.displayTitle}`,
        detail: `Current bid: ${standing} WikiCoins.`,
        href: '/auctions',
        createdAt: lot.createdAt.toISOString(),
      });
    }

    for (const sale of recentSales) {
      notifications.push({
        id: `sale:${sale.id}`,
        kind: 'sale',
        title: `${sale.userCard.card.displayTitle} sold`,
        detail: `Sold for ${sale.currentBid.toLocaleString()} WikiCoins. Your proceeds were added to your balance.`,
        href: '/auctions',
        createdAt: sale.updatedAt.toISOString(),
      });
    }

    for (const gift of proGifts) {
      notifications.push({
        id: `pro_gift:${gift.id}`,
        kind: 'pro_gift',
        title: `${gift.sender.username} gifted you PRO`,
        detail: `${gift.months === 12 ? '1 year' : `${gift.months} month${gift.months === 1 ? '' : 's'}`} of WikiDecks PRO, active now.`,
        href: '/pro',
        createdAt: gift.createdAt.toISOString(),
      });
    }

    for (const prize of contestPrizes) {
      const cards = prize.prizeCardIds.length;
      notifications.push({
        id: `contest_prize:${prize.id}`,
        kind: 'contest_prize',
        title: `You finished #${prize.rank} in the weekly contest`,
        detail: `You won ${prize.coins.toLocaleString()} WikiCoins${cards > 0 ? ` and a ${cards}-card prize pack, already in your collection` : ''}.`,
        href: '/leaderboard#contest',
        createdAt: prize.createdAt.toISOString(),
      });
    }

    notifications.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

    return NextResponse.json({ notifications: notifications.slice(0, 30) });
  } catch (error) {
    console.error('[notifications] failed:', error);
    return NextResponse.json({ error: 'Could not load notifications.' }, { status: 500 });
  }
}
