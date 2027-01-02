import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { coinReason } from '@/lib/coin-ledger';
import { botsEnabledFlag } from '@/lib/bots';
import { BATTLE_VICTORY_POINTS, guildWeek } from '@/lib/guilds';
import {
  QUEST_BONUS_COINS,
  QUEST_BONUS_ID,
  WIN_BATTLES_WITHOUT_QUICK_MATCH,
  canClaimQuest,
  questCoins,
  weeklyQuests,
  type QuestDefinition,
  type QuestId,
} from '@/lib/weekly-quests';
import { prisma } from '@/lib/prisma';
import { steadyTransaction } from '@/lib/server/steady-transaction';

type Db = typeof prisma | Prisma.TransactionClient;

/** How far a player is on one quest this week, read from the game's own tables. */
async function countQuest(db: Db, userId: string, id: QuestId, start: Date, end: Date) {
  const inWeek = { gte: start, lt: end };
  switch (id) {
    case 'win_battles': {
      const rows = await db.playerActivity.findMany({
        where: { userId, kind: 'BATTLE', createdAt: inWeek },
        select: { sourceKey: true, points: true },
      });
      // A group battle row is a win only for the player who topped the table.
      return rows.filter(
        (row) => !row.sourceKey.startsWith('group:') || row.points >= BATTLE_VICTORY_POINTS,
      ).length;
    }
    case 'open_boosters': {
      // Bought, themed and monthly packs leave a purchase; free and daily PRO
      // packs leave a `recordPackOpening` row.
      const [bought, free] = await Promise.all([
        db.packPurchase.count({ where: { userId, createdAt: inWeek } }),
        db.playerActivity.count({ where: { userId, kind: 'PACK', createdAt: inWeek } }),
      ]);
      return bought + free;
    }
    case 'bid_auctions': {
      const bids = await db.bid.findMany({
        where: { bidderId: userId, createdAt: inWeek, auction: { sellerId: { not: userId } } },
        select: { auctionId: true },
        distinct: ['auctionId'],
      });
      return bids.length;
    }
    case 'list_auction':
      return db.auction.count({ where: { sellerId: userId, createdAt: inWeek } });
    case 'sell_auction':
      return db.auction.count({
        where: {
          sellerId: userId,
          status: 'COMPLETED',
          highestBidderId: { not: null },
          updatedAt: inWeek,
        },
      });
    case 'send_trade':
      return db.trade.count({
        where: { senderId: userId, receiverId: { not: userId }, createdAt: inWeek },
      });
    case 'add_friend':
      // A friendship that became accepted this week, whoever asked first.
      return db.friendship.count({
        where: {
          status: 'ACCEPTED',
          updatedAt: inWeek,
          OR: [{ requesterId: userId }, { addresseeId: userId }],
        },
      });
  }
}

async function questState(db: Db, userId: string, now: number) {
  const week = guildWeek(now);
  const quests = weeklyQuests(now);
  const [counts, claims] = await Promise.all([
    Promise.all(quests.map((q) => countQuest(db, userId, q.id, week.start, week.end))),
    db.weeklyQuestClaim.findMany({
      where: { userId, weekKey: week.key },
      select: { questId: true },
    }),
  ]);
  const progress: Partial<Record<QuestId, number>> = {};
  quests.forEach((q, i) => (progress[q.id] = counts[i] ?? 0));
  return { week, quests, progress, claimed: claims.map((c) => c.questId) };
}

export interface WeeklyQuestView extends QuestDefinition {
  progress: number;
  done: boolean;
  claimed: boolean;
}

/** This week's quests with the player's progress, for the page. */
export async function weeklyQuestBoard(userId: string, now = Date.now()) {
  const state = await questState(prisma, userId, now);
  const quickMatch = botsEnabledFlag(process.env.BOTS_ENABLED);
  const quests: WeeklyQuestView[] = state.quests.map((q) => {
    const claimed = state.claimed.includes(q.id);
    // A paid quest stays done, even if the new friend leaves the next day.
    const progress = claimed ? q.goal : Math.min(q.goal, state.progress[q.id] ?? 0);
    const hint = q.id === 'win_battles' && !quickMatch ? WIN_BATTLES_WITHOUT_QUICK_MATCH : q.hint;
    return { ...q, hint, progress, done: progress >= q.goal, claimed };
  });
  return {
    weekKey: state.week.key,
    resetInMs: state.week.resetInMs,
    quests,
    bonus: {
      coins: QUEST_BONUS_COINS,
      ready: quests.every((q) => q.done),
      claimed: state.claimed.includes(QUEST_BONUS_ID),
    },
  };
}

export type WeeklyQuestBoard = Awaited<ReturnType<typeof weeklyQuestBoard>>;

export class WeeklyQuestError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const REFUSALS = {
  unknown: 'That quest is not on this week’s list.',
  not_done: 'Finish the quest first.',
  already_claimed: 'You already claimed this reward this week.',
} as const;

/** Pays one finished quest (or the bonus) once per week. */
export async function claimWeeklyQuest(userId: string, claimId: unknown, now = Date.now()) {
  if (typeof claimId !== 'string' || claimId.length > 40)
    throw new WeeklyQuestError(REFUSALS.unknown);
  try {
    return await steadyTransaction(async (tx) => {
      const player = await tx.user.findUnique({ where: { id: userId }, select: { isBot: true } });
      if (!player || player.isBot) throw new WeeklyQuestError('No quests for this account.', 403);
      const state = await questState(tx, userId, now);
      const verdict = canClaimQuest({ claimId, ...state });
      if (verdict !== 'ok')
        throw new WeeklyQuestError(REFUSALS[verdict], verdict === 'already_claimed' ? 409 : 400);
      const coins = questCoins(claimId, state.quests);
      await tx.weeklyQuestClaim.create({
        data: { userId, weekKey: state.week.key, questId: claimId, coins },
      });
      const user = await tx.user.update({
        where: { id: userId },
        data: { coins: { increment: coins }, coinReason: coinReason('weekly_quest', claimId) },
        select: { coins: true },
      });
      return { claimId, coins, balance: user.coins };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new WeeklyQuestError(REFUSALS.already_claimed, 409);
    throw error;
  }
}
