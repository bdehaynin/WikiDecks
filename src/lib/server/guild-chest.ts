import 'server-only';
import { Prisma } from '@/generated/prisma/client';
import { coinReason } from '@/lib/coin-ledger';
import { prisma } from '@/lib/prisma';
import { BATTLE_VICTORY_POINTS, guildWeek } from '@/lib/guilds';
import {
  CHEST_TIERS,
  canOpenChest,
  chestCoins,
  chestGoalFor,
  chestTarget,
  chestThresholds,
  reachedTiers,
  type ChestGoal,
  type ChestTier,
} from '@/lib/guild-chest';
import { STANDARD_BOOSTER_CARD_COUNT } from '@/lib/packs';
import { TIER_LIMITS } from '@/lib/pro';
import { PRO_PACK_KEY } from './guild-activity';

/** A refused chest, with the HTTP status the route answers. */
export class GuildChestError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

type Db = typeof prisma | Prisma.TransactionClient;

/**
 * Each current member's share of this week's goal. A group battle counts only
 * for the player who topped the table; everyone else there only took part. Only players count (the
 * game's own players and accounts kept off guild scoring are left out), and a
 * member who joined mid-week counts from the day they joined, so nobody can
 * bring a week of cards into a new guild.
 *
 * Cards are counted as they come out of packs, not by what members still hold: recycling or
 * trading up a card took it off the bar, and a member who did that to all of theirs could
 * not open the chest they had helped to fill.
 */
async function contributions(db: Db, guildId: string, goal: ChestGoal, now: number) {
  const week = guildWeek(now);
  const rows =
    goal.kind === 'cards'
      ? await db.$queryRaw<{ userId: string; amount: number }[]>(Prisma.sql`
          SELECT m."userId", (
            (SELECT COUNT(*) FROM pack_purchases p
              JOIN pack_purchase_cards c ON c."purchaseId" = p.id
              WHERE p."userId" = m."userId"
                AND p."createdAt" >= GREATEST(${week.start}, m."joinedAt")
                AND p."createdAt" < ${week.end})
            + (SELECT COALESCE(SUM(CASE WHEN starts_with(a."sourceKey", ${PRO_PACK_KEY})
                THEN ${TIER_LIMITS.PRO.proDailyPackSize}::int
                ELSE ${STANDARD_BOOSTER_CARD_COUNT}::int END), 0)
              FROM player_activities a
              WHERE a."userId" = m."userId" AND a.kind = 'PACK'
                AND a."createdAt" >= GREATEST(${week.start}, m."joinedAt")
                AND a."createdAt" < ${week.end})
          )::int AS amount
          FROM guild_members m
          JOIN users u ON u.id = m."userId" AND NOT u."guildScoringDisabled"
          WHERE m."guildId" = ${guildId}`)
      : await db.$queryRaw<{ userId: string; amount: number }[]>(Prisma.sql`
          SELECT m."userId", COUNT(a.id)::int AS amount
          FROM guild_members m
          JOIN users u ON u.id = m."userId" AND NOT u."guildScoringDisabled"
          LEFT JOIN guild_activities a ON a."userId" = m."userId"
            AND a."guildId" = ${guildId}
            AND a.kind = ${goal.kind === 'battles' ? 'BATTLE' : 'GIFT'}
            AND a."createdAt" >= ${week.start}
            AND a."createdAt" < ${week.end}
            AND (a."sourceKey" NOT LIKE 'group:%' OR a.points >= ${BATTLE_VICTORY_POINTS})
          WHERE m."guildId" = ${guildId}
          GROUP BY m."userId"`);
  return rows.map((row) => ({ userId: row.userId, amount: Number(row.amount) }));
}

/** One marker row per chest a guild reached in a week, in the settlement table. */
const chestMarker = (weekKey: string, guildId: string, tier: number) =>
  `chest:${weekKey}:${guildId}:${tier}`;

/**
 * The chests a guild has reached this week. A chest once reached stays so
 * until Monday, so each one is written down: members joining (a higher goal),
 * leaving or giving cards away must not lock it again.
 */
async function reachedChests(
  db: Db,
  guildId: string,
  weekKey: string,
  progress: number,
  target: number,
): Promise<ChestTier[]> {
  const tiers = CHEST_TIERS.map((t) => t.tier);
  const rows = await db.guildSeason.findMany({
    where: { month: { in: tiers.map((tier) => chestMarker(weekKey, guildId, tier)) } },
    select: { month: true },
  });
  const kept = new Set(rows.map((row) => row.month));
  const now = reachedTiers(progress, target);
  const fresh = now.filter((tier) => !kept.has(chestMarker(weekKey, guildId, tier)));
  if (fresh.length > 0)
    await db.guildSeason.createMany({
      data: fresh.map((tier) => ({ month: chestMarker(weekKey, guildId, tier) })),
      skipDuplicates: true,
    });
  return tiers.filter(
    (tier) => now.includes(tier) || kept.has(chestMarker(weekKey, guildId, tier)),
  );
}

/** Write down the chests already reached, just before the roster changes. */
export async function keepReachedChests(db: Db, guildId: string, now = Date.now()) {
  const goal = chestGoalFor(now);
  const shares = await contributions(db, guildId, goal, now);
  const progress = shares.reduce((sum, share) => sum + share.amount, 0);
  await reachedChests(db, guildId, guildWeek(now).key, progress, chestTarget(goal, shares.length));
}

async function chestState(db: Db, guildId: string, userId: string, now: number) {
  const goal = chestGoalFor(now);
  const week = guildWeek(now);
  const [shares, opened] = await Promise.all([
    contributions(db, guildId, goal, now),
    db.guildChestClaim.findMany({
      where: { userId, weekKey: week.key },
      select: { tier: true },
    }),
  ]);
  const target = chestTarget(goal, shares.length);
  const progress = shares.reduce((sum, share) => sum + share.amount, 0);
  const contribution = shares.find((share) => share.userId === userId)?.amount ?? 0;
  const reached = await reachedChests(db, guildId, week.key, progress, target);
  return {
    goal,
    week,
    shares,
    target,
    progress,
    contribution,
    reached,
    opened: opened.map((o) => o.tier),
  };
}

/** What the guild hub shows: the goal, the three chests and who helped most. */
export async function guildChest(guildId: string, userId: string, now = Date.now()) {
  const state = await chestState(prisma, guildId, userId, now);
  const top = state.shares
    .filter((share) => share.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3);
  const names = top.length
    ? await prisma.user.findMany({
        where: { id: { in: top.map((share) => share.userId) } },
        select: { id: true, username: true },
      })
    : [];
  return {
    weekKey: state.week.key,
    resetInMs: state.week.resetInMs,
    goal: { kind: state.goal.kind, label: state.goal.label, unit: state.goal.unit },
    target: state.target,
    progress: state.progress,
    contribution: state.contribution,
    chests: chestThresholds(state.target).map((chest) => ({
      tier: chest.tier,
      name: chest.name,
      needed: chest.needed,
      coins: chest.coins,
      reached: state.reached.includes(chest.tier),
      opened: state.opened.includes(chest.tier),
    })),
    topHelpers: top.map((share) => ({
      username: names.find((n) => n.id === share.userId)?.username ?? 'Guildmate',
      amount: share.amount,
    })),
  };
}

export type GuildChest = Awaited<ReturnType<typeof guildChest>>;

const REFUSALS = {
  not_reached: 'Your guild has not reached this chest yet.',
  no_contribution: 'Help your guild this week to open its chests.',
  already_opened: 'You already opened this chest this week.',
  unknown_tier: 'Unknown chest.',
} as const;

/**
 * Opens one chest of this week for one member. The unique claim row makes a
 * double click or a retried request pay once.
 */
export async function claimGuildChest(userId: string, tier: number, now = Date.now()) {
  try {
    return await prisma.$transaction(async (tx) => {
      const member = await tx.guildMember.findUnique({
        where: { userId },
        include: { user: { select: { guildScoringDisabled: true } } },
      });
      if (!member) throw new GuildChestError('Join a guild to open its chests.', 403);
      if (member.user.guildScoringDisabled)
        throw new GuildChestError('This account does not take part in guild rewards.', 403);
      const state = await chestState(tx, member.guildId, userId, now);
      const verdict = canOpenChest({
        tier,
        reached: state.reached,
        contribution: state.contribution,
        alreadyOpened: state.opened,
      });
      if (verdict !== 'ok')
        throw new GuildChestError(REFUSALS[verdict], verdict === 'already_opened' ? 409 : 400);
      const coins = chestCoins(tier)!;
      await tx.guildChestClaim.create({
        data: { userId, guildId: member.guildId, weekKey: state.week.key, tier, coins },
      });
      const user = await tx.user.update({
        where: { id: userId },
        data: {
          coins: { increment: coins },
          coinReason: coinReason('guild_chest', `${state.week.key}/${tier}`),
        },
        select: { coins: true },
      });
      const name = CHEST_TIERS.find((t) => t.tier === tier)!.name;
      return { tier, name, coins, balance: user.coins };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      throw new GuildChestError(REFUSALS.already_opened, 409);
    throw error;
  }
}
