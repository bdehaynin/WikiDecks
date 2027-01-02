/**
 * app/api/notifications/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/notifications` - the header bell feed.
 *
 * Aggregates actionable events from systems that already record them:
 * outbid auctions, incoming friend requests, incoming pending trades,
 * answers to my own trade offers (last 7 days) and Wiki Battle challenges.
 * Guild invitations link to the guild inbox.
 * PRO gifts received in the last 30 days appear too, and achievements
 * reached but not yet claimed.
 *
 * Read state is device-local (`lib/notifications.ts` compares `createdAt`
 * against a stored watermark): no table, no migration, and guests simply
 * get an empty feed.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { achievementByCode } from '@/lib/achievements';
import { catalogCardHref } from '@/lib/catalog-url-state';
import { formatWikicoins } from '@/lib/format';
import { prisma } from '@/lib/prisma';
import { auctionLotPath, soldNoticeParts } from '@/lib/sale-notice';
import { settleOwnDueAuctions } from '@/lib/server/auctions';
import { readTurnStates } from '@/lib/server/battle-turns';
import { recentBravos } from '@/lib/server/friends-feed';
import { friendsFinds } from '@/lib/server/friends-have';
import { guildAsks } from '@/lib/server/guild-asks';
import { markSeen } from '@/lib/server/presence';
import { settleExpiredBattles } from '@/lib/server/wiki-battles';
import { withRelated } from '@/lib/server/with-related';
import { friendAcceptedTitle } from '@/lib/social';
import { owesMove } from '@/lib/wiki-battle';
import { COUNTER_NOTE, offerContents, offerLine, tradeBrought, tradeOutcome } from '@/lib/trades';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Answers this close to the send came back on screen right away. */
const INSTANT_ANSWER_MS = 10_000;

/** A battle being played has no need of a notice: it comes once the player has left it. */
const LEFT_BATTLE_MS = 2 * 60_000;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const FEED_SIZE = 30;
const FRIEND_REQUESTS_READ = 20;
/** Places kept for news, so a pile of unanswered requests never hides an outbid or a sale. */
const NEWS_KEPT = 12;
/** More friend requests than this share one line. */
const FRIEND_LINES = 3;
/** More battles waiting for the player's move than this share one line. */
const BATTLE_LINES = 3;
/** Conversations with their own line. */
const MESSAGE_LINES = 10;
/** Unread conversations counted for the menu. */
const MESSAGE_COUNT_CAP = 100;

/** These run out in hours: ahead of every other notice when the list is full. */
const ON_A_CLOCK: ReadonlySet<NotificationItem['kind']> = new Set<NotificationItem['kind']>([
  'duel_challenge',
  'battle_turn',
]);

/** Notices that wait for an answer: plain news never pushes them out of a full list. */
const NEEDS_ANSWER: ReadonlySet<NotificationItem['kind']> = new Set<NotificationItem['kind']>([
  'friend_request',
  'trade_offer',
  'duel_challenge',
  'battle_turn',
  'guild_invite',
  'message',
]);

export interface NotificationItem {
  id: string;
  kind:
    | 'outbid'
    | 'friend_request'
    | 'friend_accepted'
    | 'bravo'
    | 'trade_offer'
    | 'trade_answer'
    | 'duel_challenge'
    | 'wishlist'
    | 'sale'
    | 'won'
    | 'unsold'
    | 'battle_turn'
    | 'battle_over'
    | 'guild_invite'
    | 'guild_gift'
    | 'guild_ask'
    | 'pro_gift'
    | 'achievement_ready'
    | 'message';
  title: string;
  detail: string;
  href: string;
  createdAt: string;
  /** A finished battle's result, so the bell can show a win, a loss and a draw apart. */
  outcome?: 'won' | 'lost' | 'draw';
}

/** The other player's present name: the battle's own record keeps the one they had then. */
function rivalName(
  battle: { challenger: { id: string; username: string }; opponent: { username: string } },
  userId: string,
): string {
  return battle.challenger.id === userId ? battle.opponent.username : battle.challenger.username;
}

/** "Mira", "Mira and Tomas", "Mira and 3 others". */
function listNames(names: string[]): string {
  const [first, second] = names;
  if (names.length < 3) return [first, second].filter(Boolean).join(' and ');
  return `${first} and ${names.length - 1} others`;
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ notifications: [] });
  }

  try {
    const feed = await readFeed(userId, request);
    if (!feed.due) return NextResponse.json(feed.answer);
    // Their own lots and battles end now, not when someone next opens the Auction House.
    try {
      const [lots, battles] = await Promise.all([
        settleOwnDueAuctions(userId),
        settleExpiredBattles({ userId }),
      ]);
      if (lots + battles.closed === 0) return NextResponse.json(feed.answer);
      return NextResponse.json({ ...(await readFeed(userId, request)).answer, closed: true });
    } catch (error) {
      // The notices are already read: closing is tried again at the next read.
      console.error('[notifications] closing ended lots failed:', error);
      return NextResponse.json(feed.answer);
    }
  } catch (error) {
    console.error('[notifications] failed:', error);
    return NextResponse.json({ error: 'Could not load notifications.' }, { status: 500 });
  }
}

/** The notices, and whether a lot or a battle of this player waits to be closed. */
async function readFeed(userId: string, request: Request) {
  const seen = markSeen(userId, request);
  const [
    myBids,
    friendRequests,
    tradeOffers,
    tradeAnswers,
    wishlistLots,
    recentSales,
    recentWins,
    wikiChallenges,
    guildInvites,
    proGifts,
    guildGifts,
    readyAchievements,
    unreadMessages,
    liveBattles,
    timedOutBattles,
    unsoldLots,
    acceptedRequests,
    bravos,
    finds,
    asks,
    stake,
  ] = await Promise.all([
    prisma.bid.findMany({
      where: {
        bidderId: userId,
        auction: { status: 'ACTIVE', expiresAt: { gt: new Date() } },
      },
      // The latest bid on each lot, or a long fight over one would hide the others.
      distinct: ['auctionId'],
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
            card: { select: { displayTitle: true } },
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
      take: FRIEND_REQUESTS_READ,
    }),
    prisma.trade.findMany({
      where: { receiverId: userId, status: 'PENDING' },
      select: {
        id: true,
        createdAt: true,
        senderCoins: true,
        receiverCoins: true,
        sender: { select: { username: true } },
        offeredCards: { select: { side: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
    // My own offers that got an answer (or ended on their own) this week.
    // Counters are left out: the counter itself arrives as a new offer.
    prisma.trade.findMany({
      where: {
        senderId: userId,
        status: { not: 'PENDING' },
        resolvedAt: { gt: new Date(Date.now() - WEEK_MS) },
        OR: [{ receiverNote: null }, { receiverNote: { not: COUNTER_NOTE } }],
      },
      select: {
        id: true,
        status: true,
        receiverNote: true,
        createdAt: true,
        resolvedAt: true,
        updatedAt: true,
        receiverCoins: true,
        receiver: { select: { username: true, isBot: true } },
      },
      orderBy: { resolvedAt: 'desc' },
      take: 20,
    }),
    // Wanted articles currently on the block (not my own listings).
    prisma.auction.findMany({
      where: {
        status: 'ACTIVE',
        expiresAt: { gt: new Date() },
        sellerId: { not: userId },
        // Once the player has bid, the lot has its own notices.
        bids: { none: { bidderId: userId } },
        card: { profileWantedBy: { some: { userId, notify: true } } },
      },
      select: {
        id: true,
        currentBid: true,
        startingBid: true,
        createdAt: true,
        card: { select: { displayTitle: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    prisma.auction.findMany({
      where: {
        sellerId: userId,
        status: { in: ['SOLD', 'COMPLETED'] },
        updatedAt: { gt: new Date(Date.now() - WEEK_MS) },
      },
      select: {
        id: true,
        currentBid: true,
        saleFee: true,
        updatedAt: true,
        card: { select: { displayTitle: true } },
        // Only the buyer's public username, to name them in the notice.
        highestBidder: { select: { username: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    }),
    prisma.auction.findMany({
      where: {
        highestBidderId: userId,
        status: { in: ['SOLD', 'COMPLETED'] },
        updatedAt: { gt: new Date(Date.now() - WEEK_MS) },
      },
      select: {
        id: true,
        currentBid: true,
        updatedAt: true,
        card: { select: { displayTitle: true } },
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
    // A guildmate gifted me a card I asked for (one receipt per day at most).
    prisma.guildGiftReceipt.findMany({
      where: { userId, createdAt: { gte: new Date(Date.now() - WEEK_MS) } },
      orderBy: { createdAt: 'desc' },
      take: 7,
    }),
    // Goals reached whose coins wait on the Rewards page.
    prisma.userAchievement.findMany({
      where: { userId, claimedAt: null },
      select: { id: true, unlockedAt: true, achievement: { select: { code: true } } },
      orderBy: { unlockedAt: 'desc' },
      // All of them: the notice says how many there are.
      take: 200,
    }),
    prisma.directMessage.groupBy({
      by: ['senderId'],
      where: { receiverId: userId, readAt: null },
      _count: { _all: true },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } },
      take: MESSAGE_COUNT_CAP,
    }),
    prisma.wikiBattle.findMany({
      where: {
        OR: [{ challengerId: userId }, { opponentId: userId }],
        status: { in: ['deck_selection', 'active'] },
        expiresAt: { gt: new Date() },
        updatedAt: { lt: new Date(Date.now() - LEFT_BATTLE_MS) },
      },
      select: {
        id: true,
        status: true,
        updatedAt: true,
        challenger: { select: { id: true, username: true } },
        opponent: { select: { username: true } },
      },
      // The clock that runs out first comes first.
      orderBy: { expiresAt: 'asc' },
      take: 50,
    }),
    // Ended by the 24-hour clock, so nobody was there to see it.
    prisma.wikiBattle.findMany({
      where: {
        OR: [{ challengerId: userId }, { opponentId: userId }],
        status: 'completed',
        updatedAt: { gt: new Date(Date.now() - WEEK_MS) },
        state: { path: ['reason'], equals: 'timeout' },
      },
      select: {
        id: true,
        updatedAt: true,
        challenger: { select: { id: true, username: true } },
        opponent: { select: { username: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 5,
    }),
    prisma.auction.findMany({
      where: {
        sellerId: userId,
        status: 'EXPIRED',
        updatedAt: { gt: new Date(Date.now() - WEEK_MS) },
      },
      select: { id: true, updatedAt: true, card: { select: { displayTitle: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 5,
    }),
    // A player run by the game accepts at once, on the page.
    prisma.friendship.findMany({
      where: {
        requesterId: userId,
        status: 'ACCEPTED',
        updatedAt: { gt: new Date(Date.now() - WEEK_MS) },
        addressee: { isBot: false },
      },
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        addressee: { select: { username: true, createdAt: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 10,
    }),
    recentBravos(userId, new Date(Date.now() - WEEK_MS)),
    friendsFinds(userId, new Date(Date.now() - WEEK_MS)),
    guildAsks(userId, new Date(Date.now() - WEEK_MS)),
    // A lot not closed yet or a bid on one: the bell then asks more often on the auction pages.
    prisma.$queryRaw<Array<{ atStake: boolean; due: boolean }>>`
        SELECT EXISTS (
          SELECT 1 FROM "auctions" WHERE "sellerId" = ${userId} AND "status" = 'ACTIVE'
        ) OR EXISTS (
          SELECT 1 FROM "bids" b JOIN "auctions" a ON a."id" = b."auctionId"
          WHERE b."bidderId" = ${userId} AND a."status" = 'ACTIVE'
        ) AS "atStake",
        EXISTS (
          SELECT 1 FROM "auctions" WHERE "status" = 'ACTIVE' AND "expiresAt" <= (NOW() AT TIME ZONE 'UTC')
            AND ("sellerId" = ${userId} OR "highestBidderId" = ${userId})
        ) OR EXISTS (
          SELECT 1 FROM "wiki_battles" WHERE "status" IN ('pending', 'deck_selection', 'active')
            AND "expiresAt" <= (NOW() AT TIME ZONE 'UTC') AND ("challengerId" = ${userId} OR "opponentId" = ${userId})
        ) AS "due"
      `,
  ]);

  const turns = await readTurnStates(
    [...liveBattles, ...timedOutBattles].map((battle) => battle.id),
  );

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
  // The receipt does not say who gave: the points of the gift do, under its key.
  const giftKeys = guildGifts.map((gift) => `gift:${gift.id}`);
  const giftPoints = giftKeys.length
    ? await prisma.guildActivity.findMany({
        where: { sourceKey: { in: giftKeys } },
        select: { sourceKey: true, userId: true },
      })
    : [];
  const givers = giftPoints.length
    ? await prisma.user.findMany({
        where: { id: { in: giftPoints.map((points) => points.userId) } },
        select: { id: true, username: true },
      })
    : [];
  const giverOf = (giftId: string) => {
    const points = giftPoints.find((row) => row.sourceKey === `gift:${giftId}`);
    return givers.find((giver) => giver.id === points?.userId)?.username ?? 'A guildmate';
  };
  for (const gift of guildGifts)
    notifications.push({
      id: `guild_gift:${gift.id}`,
      kind: 'guild_gift',
      title: `${giverOf(gift.id)} gifted you a card`,
      detail: 'The card you asked your guild for is in your collection.',
      href: '/collection',
      createdAt: gift.createdAt.toISOString(),
    });
  for (const challenge of withRelated(wikiChallenges, 'challenger')) {
    notifications.push({
      id: `battle:${challenge.id}`,
      kind: 'duel_challenge',
      title: `Battle challenge from ${challenge.challenger.username}`,
      detail: 'Accept the challenge, then choose your three-card deck.',
      href: `/battle/${challenge.id}`,
      createdAt: challenge.createdAt.toISOString(),
    });
  }

  const myTurns: NotificationItem[] = [];
  for (const battle of withRelated(liveBattles, 'challenger', 'opponent')) {
    const state = turns.get(battle.id);
    if (!state || !owesMove(battle.status, state, userId)) continue;
    const rival = rivalName(battle, userId);
    myTurns.push({
      id: `battle_turn:${battle.id}`,
      kind: 'battle_turn',
      title: `Your turn against ${rival}`,
      detail:
        battle.status === 'deck_selection'
          ? 'Choose your deck to start the battle.'
          : state.pending
            ? 'You were attacked. Answer the quiz to defend.'
            : 'Pick a card to attack with.',
      href: `/battle/${battle.id}`,
      createdAt: new Date(battle.updatedAt.getTime() + LEFT_BATTLE_MS).toISOString(),
    });
  }
  if (myTurns.length > BATTLE_LINES) {
    const newest = myTurns.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    notifications.push({
      ...newest,
      id: 'battle_turn:all',
      title: `Your turn in ${myTurns.length} battles`,
      detail: 'The one that ends soonest is first on the Battle page.',
      href: '/battle',
    });
  } else notifications.push(...myTurns);
  for (const battle of withRelated(timedOutBattles, 'challenger', 'opponent')) {
    const state = turns.get(battle.id);
    if (!state) continue;
    const rival = rivalName(battle, userId);
    notifications.push({
      id: `battle_over:${battle.id}`,
      kind: 'battle_over',
      title: !state.winnerId
        ? `Your battle against ${rival} ended in a draw`
        : state.winnerId === userId
          ? `You won against ${rival}`
          : `You lost against ${rival}`,
      detail: !state.winnerId
        ? 'Nobody attacked within 24 hours.'
        : state.winnerId === userId
          ? `${rival} did not play within 24 hours.`
          : 'You did not play within 24 hours.',
      href: `/battle/${battle.id}`,
      createdAt: battle.updatedAt.toISOString(),
      outcome: !state.winnerId ? 'draw' : state.winnerId === userId ? 'won' : 'lost',
    });
  }

  for (const bid of latestByAuction.values()) {
    if (bid.auction.highestBidderId === userId) continue;
    notifications.push({
      id: `outbid:${bid.auction.id}`,
      kind: 'outbid',
      title: `You were outbid on ${bid.auction.card.displayTitle}`,
      detail: `The bid is now ${formatWikicoins(bid.auction.currentBid)}. Your WikiCoins are back in your balance.`,
      href: auctionLotPath(bid.auction.id),
      createdAt: bid.auction.updatedAt.toISOString(),
    });
  }

  const newestRequest = friendRequests[0];
  if (newestRequest && friendRequests.length > FRIEND_LINES) {
    const count =
      friendRequests.length < FRIEND_REQUESTS_READ
        ? friendRequests.length
        : await prisma.friendship.count({ where: { addresseeId: userId, status: 'PENDING' } });
    notifications.push({
      id: `friends:${newestRequest.id}`,
      kind: 'friend_request',
      title: `${count.toLocaleString('en-US')} friend requests`,
      detail: `The latest is from ${newestRequest.requester.username}. Answer them on the Friends page.`,
      href: '/friends',
      createdAt: newestRequest.createdAt.toISOString(),
    });
  }
  for (const request of friendRequests.length > FRIEND_LINES
    ? []
    : withRelated(friendRequests, 'requester')) {
    notifications.push({
      id: `friend:${request.id}`,
      kind: 'friend_request',
      title: `Friend request from ${request.requester.username}`,
      detail: 'Accept or decline it on the Friends page.',
      href: '/friends',
      createdAt: request.createdAt.toISOString(),
    });
  }

  for (const trade of withRelated(tradeOffers, 'sender')) {
    const theirCards = trade.offeredCards.filter((card) => card.side === 'SENDER').length;
    const myCards = trade.offeredCards.length - theirCards;
    notifications.push({
      id: `trade:${trade.id}`,
      kind: 'trade_offer',
      title: `Trade offer from ${trade.sender.username}`,
      detail: offerLine(
        offerContents(theirCards, trade.senderCoins),
        offerContents(myCards, trade.receiverCoins),
      ),
      href: '/trades',
      createdAt: trade.createdAt.toISOString(),
    });
  }

  const completedTrades = tradeAnswers
    .filter((trade) => tradeOutcome(trade.status, trade.receiverNote).label === 'Completed')
    .map((trade) => trade.id);
  const cardsBrought = completedTrades.length
    ? await prisma.tradeCard.findMany({
        where: { tradeId: { in: completedTrades }, side: 'RECEIVER' },
        select: {
          tradeId: true,
          userCard: { select: { card: { select: { displayTitle: true } } } },
        },
      })
    : [];
  for (const trade of withRelated(tradeAnswers, 'receiver')) {
    const outcome = tradeOutcome(trade.status, trade.receiverNote);
    // Offers I withdrew myself need no news.
    if (outcome.label === 'Cancelled' && !outcome.reason) continue;
    // A bot answers inside the send request, and the page already said so.
    const answeredAt = trade.resolvedAt ?? trade.updatedAt;
    const instant = answeredAt.getTime() - trade.createdAt.getTime() < INSTANT_ANSWER_MS;
    if (instant && trade.receiver.isBot) continue;
    const who = trade.receiver.username;
    const title =
      outcome.label === 'Completed'
        ? `${who} accepted your trade`
        : outcome.label === 'Declined'
          ? `${who} declined your trade`
          : outcome.label === 'Expired'
            ? `Your trade offer to ${who} expired`
            : `Your trade offer to ${who} was cancelled`;
    notifications.push({
      id: `trade_answer:${trade.id}`,
      kind: 'trade_answer',
      title,
      detail:
        outcome.label === 'Completed'
          ? tradeBrought(
              cardsBrought.flatMap((slot) =>
                // A copy discarded since then may be gone.
                slot.tradeId === trade.id ? (slot.userCard?.card?.displayTitle ?? []) : [],
              ),
              trade.receiverCoins,
            )
          : (outcome.reason ?? 'See it in your trade history.'),
      href: '/trades?tab=history',
      createdAt: answeredAt.toISOString(),
    });
  }

  for (const lot of wishlistLots) {
    notifications.push({
      id: `wishlist:${lot.id}`,
      kind: 'wishlist',
      title: `${lot.card.displayTitle} is up for auction`,
      detail:
        lot.currentBid > 0
          ? `It's on your wishlist. The bid is now ${formatWikicoins(lot.currentBid)}.`
          : `It's on your wishlist. Bids start at ${formatWikicoins(lot.startingBid)}.`,
      href: auctionLotPath(lot.id),
      createdAt: lot.createdAt.toISOString(),
    });
  }

  for (const sale of recentSales) {
    const { buyer } = soldNoticeParts({
      buyerName: sale.highestBidder?.username ?? null,
      cardTitle: null,
    });
    notifications.push({
      id: `sale:${sale.id}`,
      kind: 'sale',
      title: `${sale.card.displayTitle} sold`,
      detail: `${buyer} bought it for ${formatWikicoins(sale.currentBid)}. You received ${formatWikicoins(sale.currentBid - sale.saleFee)}.`,
      href: '/auctions?tab=sales',
      createdAt: sale.updatedAt.toISOString(),
    });
  }

  for (const lot of unsoldLots) {
    notifications.push({
      id: `unsold:${lot.id}`,
      kind: 'unsold',
      title: `${lot.card.displayTitle} did not sell`,
      detail: 'Nobody bid on it. The card is back in your collection.',
      href: '/auctions?tab=listings',
      createdAt: lot.updatedAt.toISOString(),
    });
  }

  for (const accepted of withRelated(acceptedRequests, 'addressee')) {
    notifications.push({
      id: `friend_accepted:${accepted.id}`,
      kind: 'friend_accepted',
      title: friendAcceptedTitle(accepted.addressee, accepted),
      detail: 'You can now trade, chat and battle together.',
      href: '/friends',
      createdAt: accepted.updatedAt.toISOString(),
    });
  }

  // One line for the week's bravos: each new one brings it back as unread.
  if (bravos) {
    const { names, latest } = bravos;
    notifications.push({
      id: 'bravo',
      kind: 'bravo',
      title: `${listNames(names)} said bravo`,
      detail:
        latest.kind === 'win'
          ? 'For a battle you won.'
          : latest.subject
            ? `For ${latest.kind === 'pull' ? 'pulling' : 'unlocking'} ${latest.subject}.`
            : 'For your week on WikiDecks.',
      href: '/friends',
      createdAt: latest.at.toISOString(),
    });
  }

  // One line too for the wished cards that friends found.
  if (finds) {
    const { count, latest } = finds;
    notifications.push({
      id: 'friends-finds',
      kind: 'wishlist',
      title:
        count === 1
          ? `${latest.username} has ${latest.title}`
          : `Friends have ${count} cards you want`,
      detail:
        count === 1
          ? "It's on your wishlist."
          : `The latest is ${latest.title}, from ${latest.username}.`,
      href:
        count === 1
          ? catalogCardHref({ id: latest.cardId, displayTitle: latest.title })
          : '/collection/wishlist?show=friends',
      createdAt: latest.at.toISOString(),
    });
  }

  // And one for the cards guildmates ask for that the player has to spare.
  if (asks) {
    const { count, latest } = asks;
    notifications.push({
      id: 'guild-asks',
      kind: 'guild_ask',
      title:
        count === 1
          ? `${latest.username} asks for ${latest.title}`
          : `Guildmates ask for ${count} cards you have`,
      detail:
        count === 1
          ? 'You have a spare to gift.'
          : `The latest is ${latest.title}, for ${latest.username}.`,
      href: '/guilds?show=requests',
      createdAt: latest.at.toISOString(),
    });
  }

  for (const win of recentWins) {
    notifications.push({
      id: `won:${win.id}`,
      kind: 'won',
      title: `You won ${win.card.displayTitle}`,
      detail: `It's in your collection. You paid ${formatWikicoins(win.currentBid)}.`,
      href: '/auctions?tab=won',
      createdAt: win.updatedAt.toISOString(),
    });
  }

  for (const gift of withRelated(proGifts, 'sender')) {
    notifications.push({
      id: `pro_gift:${gift.id}`,
      kind: 'pro_gift',
      title: `${gift.sender.username} gifted you PRO`,
      detail: `${gift.months === 12 ? '1 year' : `${gift.months} month${gift.months === 1 ? '' : 's'}`} of WikiDecks PRO, active now.`,
      href: '/pro',
      createdAt: gift.createdAt.toISOString(),
    });
  }

  // One line for all of them: a good evening can unlock a dozen, all claimed
  // on the same page. It carries the newest one's id, so the next unlock is new.
  const claimable = readyAchievements.flatMap((ready) => {
    const def = achievementByCode(ready.achievement.code);
    return def && def.rewardWB > 0 ? [{ ready, def }] : [];
  });
  if (claimable.length > 0) {
    const newest = claimable.reduce((a, b) => (b.ready.unlockedAt > a.ready.unlockedAt ? b : a));
    const coins = claimable.reduce((sum, { def }) => sum + def.rewardWB, 0);
    notifications.push({
      id: `achievement_ready:${newest.ready.id}`,
      kind: 'achievement_ready',
      title:
        claimable.length === 1
          ? `Achievement unlocked: ${newest.def.name}`
          : `${claimable.length} achievements unlocked`,
      detail: `Claim your ${coins.toLocaleString('en-US')} WikiCoins on the Rewards page.`,
      href: '/rewards',
      createdAt: newest.ready.unlockedAt.toISOString(),
    });
  }

  // One line per sender, so a long chat never fills the list.
  const messageLines = unreadMessages.slice(0, MESSAGE_LINES);
  const senders = messageLines.length
    ? await prisma.user.findMany({
        where: { id: { in: messageLines.map((row) => row.senderId) } },
        select: { id: true, username: true },
      })
    : [];
  const senderNames = new Map(senders.map((sender) => [sender.id, sender.username]));
  for (const row of messageLines) {
    const username = senderNames.get(row.senderId);
    const latest = row._max.createdAt;
    if (!username || !latest) continue;
    const count = row._count._all;
    notifications.push({
      id: `message:${row.senderId}`,
      kind: 'message',
      title: `${count === 1 ? 'New message' : `${count} new messages`} from ${username}`,
      detail: 'Read it in Messages.',
      href: `/messages?with=${row.senderId}`,
      createdAt: latest.toISOString(),
    });
  }

  const newestFirst = (a: NotificationItem, b: NotificationItem) =>
    a.createdAt < b.createdAt ? 1 : -1;
  notifications.sort(newestFirst);
  const waiting = notifications.filter((item) => NEEDS_ANSWER.has(item.kind));
  waiting.sort((a, b) => Number(ON_A_CLOCK.has(b.kind)) - Number(ON_A_CLOCK.has(a.kind)));
  const news = notifications.filter((item) => !NEEDS_ANSWER.has(item.kind));
  const feed = [...waiting.slice(0, FEED_SIZE - Math.min(NEWS_KEPT, news.length)), ...news]
    .slice(0, FEED_SIZE)
    .sort(newestFirst);

  await seen;
  return {
    due: stake[0]?.due === true,
    answer: {
      notifications: feed,
      unreadConversations: unreadMessages.length,
      atStake: stake[0]?.atStake !== false,
    },
  };
}
