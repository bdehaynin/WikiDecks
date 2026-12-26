/**
 * app/api/notifications/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/notifications` - the header bell feed.
 *
 * Aggregates actionable events from systems that already record them:
 * outbid auctions, incoming friend requests, incoming pending trades,
 * answers to my own trade offers (last 7 days),
 * tactical duel challenges and group-battle room invites. Guild invitations link to the guild inbox.
 * PRO gifts received in the last 30 days appear too, weekly contest
 * prizes from the last 7 days (a winner's sealed PRO pack until it is
 * opened), and achievements reached but not yet
 * claimed.
 *
 * Read state is device-local (`lib/notifications.ts` compares `createdAt`
 * against a stored watermark): no table, no migration, and guests simply
 * get an empty feed.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { achievementByCode } from '@/lib/achievements';
import { CONTEST_PRIZE_ANCHOR } from '@/lib/contests';
import { formatWikicoins } from '@/lib/format';
import { prisma } from '@/lib/prisma';
import { rarityRank } from '@/lib/scoring';
import { auctionSearchPath, soldNoticeParts } from '@/lib/sale-notice';
import { owesMove, type BattleState } from '@/lib/wiki-battle';
import { COUNTER_NOTE, offerContents, tradeOutcome } from '@/lib/trades';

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
  'room_invite',
  'guild_invite',
  'contest_prize',
  'message',
]);

export interface NotificationItem {
  id: string;
  kind:
    | 'outbid'
    | 'friend_request'
    | 'friend_accepted'
    | 'trade_offer'
    | 'trade_answer'
    | 'duel_challenge'
    | 'room_invite'
    | 'wishlist'
    | 'sale'
    | 'won'
    | 'unsold'
    | 'battle_turn'
    | 'battle_over'
    | 'guild_invite'
    | 'guild_gift'
    | 'pro_gift'
    | 'contest_prize'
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
      tradeAnswers,
      challenges,
      invites,
      wishlistLots,
      recentSales,
      recentWins,
      wikiChallenges,
      guildInvites,
      proGifts,
      contestPrizes,
      guildGifts,
      readyAchievements,
      unreadMessages,
      liveBattles,
      timedOutBattles,
      unsoldLots,
      acceptedRequests,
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
          receiver: { select: { username: true, isBot: true } },
        },
        orderBy: { resolvedAt: 'desc' },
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
        // An invite to a room that has started or closed leads nowhere.
        where: { inviteeId: userId, status: 'PENDING', room: { status: 'LOBBY' } },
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
      prisma.contestResult.findMany({
        // A sealed PRO pack stays in the list until it is opened.
        where: {
          userId,
          OR: [
            {
              coins: { gt: 0 },
              createdAt: { gt: new Date(Date.now() - WEEK_MS) },
            },
            { proPack: true, proPackOpenedAt: null },
          ],
        },
        select: {
          id: true,
          rank: true,
          coins: true,
          prizeCardIds: true,
          proPack: true,
          proPackOpenedAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 2,
      }),
      // A guildmate gifted me a card I asked for (one receipt per day at most).
      prisma.guildGiftReceipt.findMany({
        where: { userId, createdAt: { gte: new Date(Date.now() - WEEK_MS) } },
        orderBy: { createdAt: 'desc' },
        take: 7,
      }),
      // Goals reached whose coins wait on the Achievements page.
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
          state: true,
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
          state: true,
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
        select: { id: true, updatedAt: true, addressee: { select: { username: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 10,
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

    for (const battle of liveBattles) {
      const state = battle.state as unknown as BattleState;
      if (!owesMove(battle.status, state, userId)) continue;
      const rival = rivalName(battle, userId);
      notifications.push({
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
    for (const battle of timedOutBattles) {
      const state = battle.state as unknown as BattleState;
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
        title: `Outbid on ${bid.auction.card.displayTitle}`,
        detail: `Current bid: ${formatWikicoins(bid.auction.currentBid)}. Any WikiCoins you had held for this bid were refunded automatically.`,
        href: auctionSearchPath(bid.auction.card.displayTitle),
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
    for (const request of friendRequests.length > FRIEND_LINES ? [] : friendRequests) {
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
      const theirCards = trade.offeredCards.filter((card) => card.side === 'SENDER').length;
      const myCards = trade.offeredCards.length - theirCards;
      notifications.push({
        id: `trade:${trade.id}`,
        kind: 'trade_offer',
        title: `Trade offer from ${trade.sender.username}`,
        detail: `They give ${offerContents(theirCards, trade.senderCoins)} for ${offerContents(myCards, trade.receiverCoins)} of yours.`,
        href: '/trades',
        createdAt: trade.createdAt.toISOString(),
      });
    }

    for (const trade of tradeAnswers) {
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
            ? 'The cards and WikiCoins have moved. See them in your collection.'
            : (outcome.reason ?? 'See it in your trade history.'),
        href: '/trades?tab=history',
        createdAt: answeredAt.toISOString(),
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
      notifications.push({
        id: `wishlist:${lot.id}`,
        kind: 'wishlist',
        title: `Wishlist card listed: ${lot.card.displayTitle}`,
        detail:
          lot.currentBid > 0
            ? `Current bid: ${formatWikicoins(lot.currentBid)}.`
            : `Bids start at ${formatWikicoins(lot.startingBid)}.`,
        href: auctionSearchPath(lot.card.displayTitle),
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
        detail: `${buyer} bought it for ${formatWikicoins(sale.currentBid)}. Your proceeds were added to your balance.`,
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
        href: '/collection',
        createdAt: lot.updatedAt.toISOString(),
      });
    }

    for (const accepted of acceptedRequests) {
      notifications.push({
        id: `friend_accepted:${accepted.id}`,
        kind: 'friend_accepted',
        title: `${accepted.addressee.username} accepted your friend request`,
        detail: 'You can now trade, chat and battle together.',
        href: '/friends',
        createdAt: accepted.updatedAt.toISOString(),
      });
    }

    for (const win of recentWins) {
      notifications.push({
        id: `won:${win.id}`,
        kind: 'won',
        title: `You won ${win.card.displayTitle}`,
        detail: `It is in your collection, for ${formatWikicoins(win.currentBid)}.`,
        href: '/auctions?tab=won',
        createdAt: win.updatedAt.toISOString(),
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

    // The winner's PRO pack waits on the Packs page, so its notice opens
    // there. The older 5-card prize went straight into the collection, so
    // its notice names the cards, best first, and says where they are.
    const prizeCardIds = [
      ...new Set(
        contestPrizes.filter((prize) => !prize.proPack).flatMap((prize) => prize.prizeCardIds),
      ),
    ];
    const prizeCards = prizeCardIds.length
      ? await prisma.card.findMany({
          where: { id: { in: prizeCardIds } },
          select: { id: true, displayTitle: true, rarity: true },
        })
      : [];
    const prizeCardById = new Map(prizeCards.map((card) => [card.id, card]));
    for (const prize of contestPrizes) {
      if (prize.proPack) {
        const sealed = prize.proPackOpenedAt === null;
        notifications.push({
          id: `contest_prize:${prize.id}`,
          kind: 'contest_prize',
          title: 'You won the weekly contest',
          detail: sealed
            ? `You won ${prize.coins.toLocaleString('en-US')} WikiCoins and a free PRO pack. Tap to open it on the Packs page.`
            : `You won ${prize.coins.toLocaleString('en-US')} WikiCoins and a free PRO pack, already opened.`,
          href: sealed ? `/pack#${CONTEST_PRIZE_ANCHOR}` : '/leaderboard#contest',
          createdAt: prize.createdAt.toISOString(),
        });
        continue;
      }
      const names = prize.prizeCardIds
        .map((id) => prizeCardById.get(id))
        .filter((card) => card !== undefined)
        .sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity))
        .map((card) => card.displayTitle);
      notifications.push({
        id: `contest_prize:${prize.id}`,
        kind: 'contest_prize',
        title: `You finished #${prize.rank} in the weekly contest`,
        detail: contestPrizeDetail(prize.coins, prize.prizeCardIds.length, names),
        href: '/leaderboard#contest',
        createdAt: prize.createdAt.toISOString(),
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
        detail: `Claim your ${coins.toLocaleString('en-US')} WikiCoins on the Achievements page.`,
        href: '/achievements',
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

    return NextResponse.json({
      notifications: feed,
      unreadConversations: unreadMessages.length,
    });
  } catch (error) {
    console.error('[notifications] failed:', error);
    return NextResponse.json({ error: 'Could not load notifications.' }, { status: 500 });
  }
}

/**
 * The older prize (before the week of 2026-12-21): "You won 500 WikiCoins
 * and 5 cards, already in your collection: Charles III, Sukhoi Su-57 and 3
 * more. Tap to see them." Names the best two so the prize reads as cards.
 * Everyone but the winner now gets coins only: "You won 300 WikiCoins."
 */
function contestPrizeDetail(coins: number, cardCount: number, names: string[]): string {
  const won = `You won ${coins.toLocaleString('en-US')} WikiCoins`;
  if (cardCount === 0) return `${won}.`;
  const cards = `${cardCount} card${cardCount === 1 ? '' : 's'}`;
  const shown = names.slice(0, 2);
  const rest = cardCount - shown.length;
  const list =
    shown.length === 0
      ? ''
      : rest > 0
        ? `: ${shown.join(', ')} and ${rest} more`
        : `: ${shown.length === 2 ? `${shown[0]} and ${shown[1]}` : shown[0]}`;
  return `${won} and ${cards}, already in your collection${list}. Tap to see them.`;
}
