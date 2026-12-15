/**
 * lib/server/achievements.ts
 * ---------------------------------------------------------------------------
 * Achievement progress and WikiBidous claims.
 *
 * Two layers, split for testability:
 *
 * - `checkAchievements(snapshot)` is pure: a database snapshot in, one
 *   progress entry per catalogue code out. Every threshold lives here, so
 *   the full 51-achievement contract is unit-tested without a database.
 * - `collectSnapshot` / `claimAchievement` own the I/O. Progress is
 *   evaluated on demand (claim time and page load), not event-sourced - no
 *   hook can miss an unlock by firing out of order, and backfilled history
 *   counts the same as fresh play.
 *
 * Claims are atomic: the catalogue upsert, the unlock row and the coin
 * credit land in one transaction, and the unique `(userId, achievementId)`
 * pair turns a double claim (or a retried request) into a 409 instead of a
 * double payout.
 */

import { prisma } from '@/lib/prisma';
import { ACHIEVEMENTS, achievementByCode, type AchievementDefinition } from '../achievements';
import { COUNTER_NOTE } from '../trades';

/** Everything the threshold checks need, gathered in a few queries. */
export interface AchievementSnapshot {
  coins: number;
  totalCards: number;
  countByRarity: Partial<Record<string, number>>;
  favorites: number;
  maxAtk: number;
  maxDef: number;
  /** Distinct rarities owned (spec ladder names). */
  tiersOwned: string[];
  /** Largest single-collection holding. */
  maxSharedCategory: number;
  /** True once a paid booster rolls an owned card. */
  hasDuplicate: boolean;
  tradesAccepted: number;
  tradesRejected: number;
  /** Counter-offers sent (countered proposals answered with a new offer). */
  countersSent: number;
  duelWins: number;
  /** Most-recent-first duel outcomes as challenger. */
  recentDuels: boolean[];
  auctionsSold: number;
  auctionsWon: number;
  legendarySold: number;
  legendaryWon: number;
  snipeWon: boolean;
  /** Already-claimed (or event-awarded) codes. */
  unlockedCodes: string[];
}

export interface ProgressEntry {
  code: string;
  name: string;
  description: string;
  category: AchievementDefinition['category'];
  rewardWB: number;
  target: number | null;
  /** Raw progress toward the target. */
  progress: number;
  /** Whole-percent bar fill, capped at 100. */
  percent: number;
  /** Threshold met (regardless of claimed state). */
  unlocked: boolean;
  /** Unlock row exists (claimed or event-awarded). */
  claimed: boolean;
}

/**
 * Leading run of wins in a most-recent-first outcome list. An empty list
 * (never dueled) streaks zero; a loss anywhere breaks the run.
 */
export function computeWinStreak(recentDuels: readonly boolean[]): number {
  let streak = 0;
  for (const won of recentDuels) {
    if (!won) break;
    streak += 1;
  }
  return streak;
}

function entry(
  def: AchievementDefinition,
  progress: number,
  unlockedCodes: ReadonlySet<string>,
): ProgressEntry {
  const target = def.target;
  const unlocked = target === null ? unlockedCodes.has(def.code) : progress >= target;
  return {
    code: def.code,
    name: def.name,
    description: def.description,
    category: def.category,
    rewardWB: def.rewardWB,
    target,
    progress,
    percent:
      target === null || target <= 0
        ? unlocked
          ? 100
          : 0
        : Math.min(100, Math.floor((progress / target) * 100)),
    unlocked,
    claimed: unlockedCodes.has(def.code),
  };
}

/**
 * Check every catalogue code against a snapshot. Pure - the unit tests pin
 * all 51 thresholds here, and the claim route trusts the same function the
 * page renders, so the two cannot disagree about what "earned" means.
 */
export function checkAchievements(snapshot: AchievementSnapshot): ProgressEntry[] {
  const unlockedCodes = new Set(snapshot.unlockedCodes);
  const byRarity = (tier: string): number => snapshot.countByRarity[tier] ?? 0;
  const streak = computeWinStreak(snapshot.recentDuels);

  const progressByCode: Record<string, number> = {
    FIRST_SUPER_RARE: byRarity('SUPER_RARE') > 0 ? 1 : 0,
    FIRST_ULTRA_RARE: byRarity('ULTRA_RARE') > 0 ? 1 : 0,
    FIRST_LEGENDARY: byRarity('LEGENDARY') > 0 ? 1 : 0,
    FIRST_DUPLICATE: snapshot.hasDuplicate ? 1 : 0,
    TEN_FAVORITES: snapshot.favorites,
    CATEGORY_HOARDER: snapshot.maxSharedCategory,
    FULL_LADDER: snapshot.tiersOwned.filter((tier) =>
      ['COMMON', 'PC', 'RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'].includes(tier),
    ).length,
    COLLECT_50: snapshot.totalCards,
    COLLECT_100: snapshot.totalCards,
    COLLECT_250: snapshot.totalCards,
    COLLECT_500: snapshot.totalCards,
    COLLECT_1000: snapshot.totalCards,
    COLLECT_2500: snapshot.totalCards,
    COLLECT_5000: snapshot.totalCards,
    COLLECT_10000: snapshot.totalCards,
    COLLECT_30000: snapshot.totalCards,
    COLLECT_50000: snapshot.totalCards,
    COLLECT_100000: snapshot.totalCards,
    TEN_SUPER_RARE: byRarity('SUPER_RARE'),
    TEN_ULTRA_RARE: byRarity('ULTRA_RARE'),
    FIVE_LEGENDARY: byRarity('LEGENDARY'),
    TEN_LEGENDARY: byRarity('LEGENDARY'),
    FORTY_LEGENDARY: byRarity('LEGENDARY'),
    GOD_ATK: snapshot.maxAtk >= 900 ? 1 : 0,
    GOD_DEF: snapshot.maxDef >= 225 ? 1 : 0,
    TRADES_5: snapshot.tradesAccepted,
    TRADES_10: snapshot.tradesAccepted,
    TRADES_50: snapshot.tradesAccepted,
    TRADES_100: snapshot.tradesAccepted,
    TRADES_300: snapshot.tradesAccepted,
    HAGGLER_50: snapshot.countersSent,
    WALK_AWAY_75: snapshot.tradesRejected,
    WINS_5: snapshot.duelWins,
    WINS_10: snapshot.duelWins,
    WINS_25: snapshot.duelWins,
    WINS_50: snapshot.duelWins,
    WINS_100: snapshot.duelWins,
    STREAK_3: streak,
    STREAK_5: streak,
    STREAK_10: streak,
    SALES_3: snapshot.auctionsSold,
    SALES_10: snapshot.auctionsSold,
    SALES_50: snapshot.auctionsSold,
    SALES_100: snapshot.auctionsSold,
    AUCTION_WINS_5: snapshot.auctionsWon,
    AUCTION_WINS_25: snapshot.auctionsWon,
    AUCTION_WINS_75: snapshot.auctionsWon,
    SELL_LEGENDARY: snapshot.legendarySold > 0 ? 1 : 0,
    WIN_LEGENDARY: snapshot.legendaryWon > 0 ? 1 : 0,
    WIN_OVER_5X: snapshot.snipeWon ? 1 : 0,
    WEALTH_3000: snapshot.coins,
  };

  return ACHIEVEMENTS.map((def) =>
    entry(def, progressByCode[def.code] ?? (unlockedCodes.has(def.code) ? 1 : 0), unlockedCodes),
  );
}

/** Gather one user's snapshot in a handful of read queries. */
export async function collectSnapshot(userId: string): Promise<AchievementSnapshot | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { coins: true },
  });
  if (!user) return null;

  const [
    copies,
    tradesAccepted,
    tradesRejected,
    countersSent,
    duelWins,
    recentDuels,
    auctionsSold,
    auctionsWon,
    legendarySold,
    legendaryWon,
    snipeCandidates,
    unlocked,
  ] = await Promise.all([
    prisma.userCard.findMany({
      where: { userId },
      select: {
        isFavorite: true,
        cardId: true,
        card: { select: { rarity: true, atk: true, def: true, categories: true } },
      },
    }),
    prisma.trade.count({
      where: { status: 'ACCEPTED', OR: [{ senderId: userId }, { receiverId: userId }] },
    }),
    prisma.trade.count({
      where: { status: 'REJECTED', OR: [{ senderId: userId }, { receiverId: userId }] },
    }),
    prisma.trade.count({
      where: { status: 'REJECTED', receiverId: userId, receiverNote: COUNTER_NOTE },
    }),
    prisma.duel.count({ where: { winnerId: userId } }),
    prisma.duel.findMany({
      where: { challengerId: userId },
      select: { winnerId: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.auction.count({
      where: { sellerId: userId, status: { in: ['SOLD', 'COMPLETED'] } },
    }),
    prisma.auction.count({
      where: { highestBidderId: userId, status: { in: ['SOLD', 'COMPLETED'] } },
    }),
    prisma.auction.count({
      where: {
        sellerId: userId,
        status: { in: ['SOLD', 'COMPLETED'] },
        userCard: { card: { rarity: 'LEGENDARY' } },
      },
    }),
    prisma.auction.count({
      where: {
        highestBidderId: userId,
        status: { in: ['SOLD', 'COMPLETED'] },
        userCard: { card: { rarity: 'LEGENDARY' } },
      },
    }),
    prisma.auction.findMany({
      where: { highestBidderId: userId, status: { in: ['SOLD', 'COMPLETED'] } },
      select: { startingBid: true, currentBid: true },
    }),
    prisma.userAchievement.findMany({
      where: { userId },
      select: { achievement: { select: { code: true } } },
    }),
  ]);

  const countByRarity: Partial<Record<string, number>> = {};
  const tierSet = new Set<string>();
  const categoryCounts = new Map<string, number>();
  const cardCounts = new Map<string, number>();
  let favorites = 0;
  let maxAtk = 0;
  let maxDef = 0;
  for (const copy of copies) {
    countByRarity[copy.card.rarity] = (countByRarity[copy.card.rarity] ?? 0) + 1;
    tierSet.add(copy.card.rarity);
    cardCounts.set(copy.cardId, (cardCounts.get(copy.cardId) ?? 0) + 1);
    if (copy.isFavorite) favorites += 1;
    if (copy.card.atk > maxAtk) maxAtk = copy.card.atk;
    if (copy.card.def > maxDef) maxDef = copy.card.def;
    for (const category of copy.card.categories) {
      const key = category.trim().toLowerCase();
      if (key) categoryCounts.set(key, (categoryCounts.get(key) ?? 0) + 1);
    }
  }

  return {
    coins: user.coins,
    totalCards: copies.length,
    countByRarity,
    favorites,
    maxAtk,
    maxDef,
    tiersOwned: [...tierSet],
    maxSharedCategory: Math.max(0, ...categoryCounts.values()),
    // Real duplicates now exist as rows: any card held twice counts.
    hasDuplicate: [...cardCounts.values()].some((count) => count >= 2),
    tradesAccepted,
    tradesRejected,
    countersSent,
    duelWins,
    recentDuels: recentDuels.map((duel) => duel.winnerId === userId),
    auctionsSold,
    auctionsWon,
    legendarySold,
    legendaryWon,
    snipeWon: snipeCandidates.some(
      (auction) => auction.startingBid > 0 && auction.currentBid > auction.startingBid * 5,
    ),
    unlockedCodes: unlocked.map((entry) => entry.achievement.code),
  };
}

/** Progress entries for the achievements page. */
export async function getAchievementProgress(
  userId: string,
): Promise<{ entries: ProgressEntry[] } | null> {
  const snapshot = await collectSnapshot(userId);
  if (!snapshot) return null;
  return { entries: checkAchievements(snapshot) };
}

export type ClaimAllResult =
  { kind: 'ok'; claimed: string[]; totalWB: number; coins: number } | { kind: 'not_found' };

/**
 * Claim every earned, unclaimed achievement in one atomic transaction.
 *
 * Thresholds are re-evaluated server-side (never trusted from the client).
 * Per-row unique violations are skipped inside the transaction so a racing
 * single-claim simply shrinks the batch instead of failing it; only
 * successfully inserted unlocks contribute to the coin credit.
 */
export async function claimAllAchievements(userId: string): Promise<ClaimAllResult> {
  const snapshot = await collectSnapshot(userId);
  if (!snapshot) return { kind: 'not_found' } as const;

  const pending = checkAchievements(snapshot).filter(
    (entry) => entry.unlocked && !entry.claimed && entry.rewardWB > 0,
  );
  if (pending.length === 0) {
    return { kind: 'ok', claimed: [], totalWB: 0, coins: snapshot.coins } as const;
  }

  const defs = pending
    .map((entry) => achievementByCode(entry.code))
    .filter((def): def is AchievementDefinition => def !== null && def.rewardWB > 0);

  const result = await prisma.$transaction(async (tx) => {
    const claimed: string[] = [];
    let totalWB = 0;
    for (const def of defs) {
      const row = await tx.achievement.upsert({
        where: { code: def.code },
        create: { code: def.code, name: def.name, description: def.description },
        update: { name: def.name, description: def.description },
        select: { id: true },
      });
      // A concurrent claim may already hold this row. Skipping duplicates in
      // SQL keeps the transaction alive: catching a unique-constraint error
      // instead leaves Postgres in an aborted transaction, so the next
      // statement failed and "Claim all" returned a 500.
      const created = await tx.userAchievement.createMany({
        data: [{ userId, achievementId: row.id }],
        skipDuplicates: true,
      });
      if (created.count === 0) continue;
      claimed.push(def.code);
      totalWB += def.rewardWB;
    }
    const updated = await tx.user.update({
      where: { id: userId },
      data: { coins: { increment: totalWB } },
      select: { coins: true },
    });
    return { claimed, totalWB, coins: updated.coins };
  });
  return { kind: 'ok', ...result } as const;
}

export type ClaimResult =
  | { kind: 'ok'; code: string; rewardWB: number; coins: number }
  | { kind: 'unknown_code' }
  | { kind: 'not_claimable' }
  | { kind: 'not_earned' }
  | { kind: 'already_claimed' }
  | { kind: 'not_found' };

/**
 * Claim an achievement's WikiBidous.
 *
 * The threshold is re-evaluated inside the claim (never trusted from the
 * client), then the catalogue upsert, unlock row and coin credit land in one
 * transaction. The unique pair makes a racing double-claim collide into a
 * 409 instead of a double payout.
 */
export async function claimAchievement(userId: string, code: string): Promise<ClaimResult> {
  const def = achievementByCode(code);
  if (!def) return { kind: 'unknown_code' } as const;
  if (def.rewardWB <= 0) return { kind: 'not_claimable' } as const;

  const snapshot = await collectSnapshot(userId);
  if (!snapshot) return { kind: 'not_found' } as const;

  const progress = checkAchievements(snapshot).find((entry) => entry.code === code);
  if (!progress) return { kind: 'unknown_code' } as const;
  if (progress.claimed) return { kind: 'already_claimed' } as const;
  if (!progress.unlocked) return { kind: 'not_earned' } as const;

  try {
    const coins = await prisma.$transaction(async (tx) => {
      const row = await tx.achievement.upsert({
        where: { code: def.code },
        create: { code: def.code, name: def.name, description: def.description },
        update: { name: def.name, description: def.description },
        select: { id: true },
      });
      await tx.userAchievement.create({ data: { userId, achievementId: row.id } });
      const updated = await tx.user.update({
        where: { id: userId },
        data: { coins: { increment: def.rewardWB } },
        select: { coins: true },
      });
      return updated.coins;
    });
    return { kind: 'ok', code, rewardWB: def.rewardWB, coins } as const;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Unique constraint')) {
      return { kind: 'already_claimed' } as const;
    }
    throw error;
  }
}
