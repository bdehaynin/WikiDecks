/**
 * lib/server/fair-play.ts
 * ---------------------------------------------------------------------------
 * Reads what a player already did today and applies the limits of
 * `lib/fair-play.ts`. Every function runs inside the transaction of the trade,
 * battle or sale it judges, with the players' rows locked first, so two that
 * finish at the same moment cannot both use the last of a limit.
 */

import { Prisma } from '@/generated/prisma/client';
import {
  battlePay,
  giftInTrade,
  giftRefusal,
  isRecentAccount,
  PAID_BATTLES_PER_PAIR,
  recentBidLimit,
  SALE_PAIR_DAYS,
  saleStanding,
  type BattlePay,
  type GiftRefusal,
  type TradeStake,
} from '@/lib/fair-play';
import type { RarityTier } from '@/lib/scoring';

type Tx = Prisma.TransactionClient;

const DAY_MS = 86_400_000;

function utcDay(at: Date): { gte: Date; lt: Date } {
  const gte = new Date(at);
  gte.setUTCHours(0, 0, 0, 0);
  return { gte, lt: new Date(gte.getTime() + DAY_MS) };
}

/** Always in the same order, so two transactions on one pair wait instead of deadlocking. */
async function lockPlayers(tx: Pick<Tx, '$queryRaw'>, ids: readonly string[]): Promise<void> {
  await tx.$queryRaw(Prisma.sql`
    SELECT "id" FROM "users" WHERE "id" IN (${Prisma.join([...new Set(ids)].sort())})
    ORDER BY "id" FOR NO KEY UPDATE
  `);
}

/**
 * The cards and coins each side of a stored trade puts in. Read from the articles: a copy
 * recycled since would take its slot with it, and the day's gifts would come out wrong.
 */
export const TRADE_STAKES_SELECT = {
  senderId: true,
  receiverId: true,
  senderCoins: true,
  receiverCoins: true,
  articles: { select: { side: true, card: { select: { id: true, rarity: true } } } },
} satisfies Prisma.TradeSelect;

type StoredTrade = Prisma.TradeGetPayload<{ select: typeof TRADE_STAKES_SELECT }>;

/** What a stored trade gives away, from whom and to whom. */
export function giftOfTrade(
  trade: StoredTrade,
): { giverId: string; receiverId: string; value: number } | null {
  const stake = (side: 'SENDER' | 'RECEIVER', coins: number): TradeStake => ({
    coins,
    cards: trade.articles
      .filter((slot) => (slot.side === 'RECEIVER') === (side === 'RECEIVER'))
      .map(({ card }) => ({ id: card.id, rarity: card.rarity as RarityTier })),
  });
  const gift = giftInTrade(
    stake('SENDER', trade.senderCoins),
    stake('RECEIVER', trade.receiverCoins),
  );
  if (!gift) return null;
  return gift.from === 'SENDER'
    ? { giverId: trade.senderId, receiverId: trade.receiverId, value: gift.value }
    : { giverId: trade.receiverId, receiverId: trade.senderId, value: gift.value };
}

/**
 * Why this trade may not go through today, or null. Trades with a player run
 * by the game are left out: it only accepts offers that are fair to it.
 */
export async function giftLimitReached(
  tx: Pick<Tx, '$queryRaw' | 'user' | 'trade'>,
  trade: StoredTrade,
  now: Date,
): Promise<GiftRefusal | null> {
  const gift = giftOfTrade(trade);
  if (!gift) return null;
  const { giverId, receiverId, value } = gift;
  await lockPlayers(tx, [giverId, receiverId]);
  const players = await tx.user.findMany({
    where: { id: { in: [giverId, receiverId] } },
    select: { id: true, isBot: true, createdAt: true, emailVerifiedAt: true },
  });
  const giver = players.find((player) => player.id === giverId);
  if (!giver || players.some((player) => player.isBot)) return null;

  const both = { in: [giverId, receiverId] };
  const today = await tx.trade.findMany({
    where: {
      status: 'ACCEPTED',
      resolvedAt: { gte: utcDay(now).gte },
      OR: [{ senderId: both }, { receiverId: both }],
      sender: { isBot: false },
      receiver: { isBot: false },
    },
    select: TRADE_STAKES_SELECT,
  });
  let givenToday = 0;
  let receivedToday = 0;
  for (const earlier of today) {
    const past = giftOfTrade(earlier);
    if (past?.giverId === giverId) givenToday += past.value;
    if (past?.receiverId === receiverId) receivedToday += past.value;
  }
  return giftRefusal({
    giverId,
    value,
    giverRecent: isRecentAccount(giver, now),
    givenToday,
    receivedToday,
  });
}

/**
 * What a battle between two players, settled now, pays: the first few against
 * the same player each UTC day in full, the next few in part, later ones
 * nothing, within a daily total per player. Only those paid in full score.
 */
export async function playerBattlePay(
  tx: Pick<Tx, '$queryRaw' | 'wikiBattle'>,
  players: readonly [string, string],
  battleId: string,
  now: Date,
): Promise<BattlePay> {
  const [a, b] = players;
  // Battles finishing at the same moment are counted one after the other.
  await lockPlayers(tx, players);
  // By finish time: battles started yesterday and won today count for today.
  const today = { id: { not: battleId }, updatedAt: { gte: utcDay(now).gte } };
  const together = {
    OR: [
      { challengerId: a, opponentId: b },
      { challengerId: b, opponentId: a },
    ],
  };
  // `counted` leaves out a win by the clock before the first defense, which pays too.
  const full = { OR: [{ counted: true }, { scoredWinnerId: { not: null } }] };
  const pairFull = await tx.wikiBattle.count({ where: { ...today, AND: [together, full] } });
  const pairReduced =
    pairFull < PAID_BATTLES_PER_PAIR
      ? 0
      : await tx.wikiBattle.count({
          where: {
            ...today,
            AND: [together, { state: { path: ['reducedPay'], equals: true } }],
          },
        });
  const fullOf = (id: string) =>
    tx.wikiBattle.count({
      where: {
        ...today,
        AND: [
          full,
          {
            OR: [
              { challengerId: id, opponent: { isBot: false } },
              { opponentId: id, challenger: { isBot: false } },
            ],
          },
        ],
      },
    });
  const busiestFull = Math.max(await fullOf(a), await fullOf(b));
  return battlePay({ pairFull, pairReduced, busiestFull });
}

/**
 * What a sale between two players counts for. Called once the lot is stamped
 * as sold and the seller paid: that payment locked the seller's row.
 */
export async function saleCounts(
  tx: Pick<Tx, 'auction' | 'playerActivity'>,
  sale: {
    auctionId: string;
    sellerId: string;
    winnerId: string;
    rarity: RarityTier;
    price: number;
    /** The day the sale scores for. */
    at: Date;
  },
): Promise<{ points: number; inPriceHistory: boolean }> {
  const { auctionId, sellerId, winnerId, rarity, price, at } = sale;
  const [previous, scored] = await Promise.all([
    tx.auction.findFirst({
      where: {
        id: { not: auctionId },
        status: 'COMPLETED',
        updatedAt: { gte: new Date(at.getTime() - SALE_PAIR_DAYS * DAY_MS) },
        OR: [
          { sellerId, highestBidderId: winnerId },
          { sellerId: winnerId, highestBidderId: sellerId },
        ],
        // Players run by the game buy at their own fair price, as often as they like.
        seller: { isBot: false },
        highestBidder: { isBot: false },
      },
      select: { id: true },
    }),
    tx.playerActivity.aggregate({
      where: { userId: sellerId, kind: 'AUCTION', createdAt: utcDay(at) },
      _sum: { points: true },
    }),
  ]);
  return saleStanding({
    rarity,
    price,
    repeated: previous !== null,
    pointsToday: scored._sum.points ?? 0,
  });
}

/** The highest bid this player may place on another player's lot, or null for no limit. */
export async function bidLimit(
  tx: Pick<Tx, 'user'>,
  bidderId: string,
  rarity: RarityTier,
  now: Date,
): Promise<number | null> {
  const bidder = await tx.user.findUnique({
    where: { id: bidderId },
    select: { isBot: true, createdAt: true, emailVerifiedAt: true },
  });
  if (!bidder || bidder.isBot || !isRecentAccount(bidder, now)) return null;
  return recentBidLimit(rarity);
}
