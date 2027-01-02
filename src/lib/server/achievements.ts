/**
 * lib/server/achievements.ts
 * ---------------------------------------------------------------------------
 * Achievement progress and WikiCoin claims.
 *
 * Two layers, split for testability:
 *
 * - `checkAchievements(snapshot)` is pure: a database snapshot in, one
 *   progress entry per catalogue code out. Every threshold lives here, so
 *   the whole catalogue is unit-tested without a database.
 * - `collectSnapshot` / `claimAchievement` own the I/O. Progress is
 *   evaluated on demand (claim time and page load), not event-sourced - no
 *   hook can miss an unlock by firing out of order, and backfilled history
 *   counts the same as fresh play.
 *
 * ## Reached, then claimed
 *
 * A `UserAchievement` row means the goal was reached; `claimedAt` means the
 * coins were paid. Whenever progress is evaluated, newly reached goals get
 * their row at once (`lockInReached`), so a reward stays earned even if the
 * number behind it later drops (coins spent, a streak broken).
 *
 * Claims are atomic: the catalogue upsert, the claim stamp and the coin
 * credit land in one transaction, and a claim only pays when it is the one
 * that set `claimedAt`, so a double claim (or a retried request) answers
 * 409 instead of paying twice.
 */

import { Prisma } from '@/generated/prisma/client';
import { coinReason } from '@/lib/coin-ledger';
import { isTopicalCategory, MAINTENANCE_CATEGORY_PATTERN } from '@/lib/categories/popular';
import { prisma } from '@/lib/prisma';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';
import { ACHIEVEMENTS, achievementByCode, type AchievementDefinition } from '../achievements';
import { catalogueRowIds } from './achievement-rows';
import { collectBattleRecord } from './battle-record';
import { steadyTransaction } from '@/lib/server/steady-transaction';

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
  /** Largest single-category holding. */
  maxSharedCategory: number;
  /** That category's name as Wikipedia writes it, or null with no categories. */
  topCategoryName: string | null;
  /** True once the player holds two copies of one card. */
  hasDuplicate: boolean;
  tradesAccepted: number;
  duelWins: number;
  /** Most-recent-first 1v1 outcomes. */
  recentDuels: boolean[];
  auctionsSold: number;
  auctionsWon: number;
  legendarySold: number;
  legendaryWon: number;
  snipeWon: boolean;
  /** Codes with an unlock row: reached (or event-awarded), claimed or not. */
  unlockedCodes: string[];
  /** Codes whose coins were already collected. */
  claimedCodes: string[];
}

export interface ProgressEntry {
  code: string;
  name: string;
  description: string;
  category: AchievementDefinition['category'];
  rewardWB: number;
  target: number | null;
  /** Tiered line the entry belongs to, if any. */
  series: string | null;
  /** Where to go to make progress. */
  href: string;
  /** Raw progress toward the target. */
  progress: number;
  /** Whole-percent bar fill, capped at 100. */
  percent: number;
  /** Goal reached (now, or earlier and locked in). */
  unlocked: boolean;
  /** Coins already collected. */
  claimed: boolean;
  /** One short hint on what is left, when the number alone does not say it. */
  detail: string | null;
}

/**
 * Best run of wins in a most-recent-first outcome list (the last 30
 * battles). An empty list (never battled) streaks zero. A run that ended
 * still counts, so a loss right after a streak no longer hides it.
 */
export function computeWinStreak(recentDuels: readonly boolean[]): number {
  let best = 0;
  let run = 0;
  for (const won of recentDuels) {
    run = won ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

const LADDER: readonly string[] = RARITY_TIERS;

function ladderDetail(tiersOwned: readonly string[]): string | null {
  const missing = RARITY_TIERS.filter((tier) => !tiersOwned.includes(tier));
  if (missing.length === 0) return null;
  return `Missing: ${missing.map((tier) => RARITY_LABELS[tier]).join(', ')}`;
}

function categoryDetail(snapshot: AchievementSnapshot): string | null {
  if (!snapshot.topCategoryName || snapshot.maxSharedCategory <= 0) return null;
  if (!isTopicalCategory(snapshot.topCategoryName)) return null;
  return `Closest: ${snapshot.topCategoryName}`;
}

function entry(
  def: AchievementDefinition,
  progress: number,
  reached: ReadonlySet<string>,
  claimedCodes: ReadonlySet<string>,
  detail: string | null,
): ProgressEntry {
  const target = def.target;
  const unlocked = reached.has(def.code) || (target !== null && progress >= target);
  return {
    code: def.code,
    name: def.name,
    description: def.description,
    category: def.category,
    rewardWB: def.rewardWB,
    target,
    series: def.series,
    href: def.href,
    progress,
    percent:
      target === null || target <= 0
        ? unlocked
          ? 100
          : 0
        : unlocked
          ? 100
          : Math.min(100, Math.floor((progress / target) * 100)),
    unlocked,
    claimed: claimedCodes.has(def.code),
    detail: unlocked ? null : detail,
  };
}

/**
 * Check every catalogue code against a snapshot. Pure - the unit tests pin
 * every threshold here, and the claim route trusts the same function the
 * page renders, so the two cannot disagree about what "earned" means.
 */
export function checkAchievements(snapshot: AchievementSnapshot): ProgressEntry[] {
  const reached = new Set(snapshot.unlockedCodes);
  const claimedCodes = new Set(snapshot.claimedCodes);
  const byRarity = (tier: string): number => snapshot.countByRarity[tier] ?? 0;
  const streak = computeWinStreak(snapshot.recentDuels);

  const progressByCode: Record<string, number> = {
    FIRST_SUPER_RARE: byRarity('SUPER_RARE') > 0 ? 1 : 0,
    FIRST_ULTRA_RARE: byRarity('ULTRA_RARE') > 0 ? 1 : 0,
    FIRST_LEGENDARY: byRarity('LEGENDARY') > 0 ? 1 : 0,
    FIRST_DUPLICATE: snapshot.hasDuplicate ? 1 : 0,
    TEN_FAVORITES: snapshot.favorites,
    CATEGORY_HOARDER: snapshot.maxSharedCategory,
    FULL_LADDER: snapshot.tiersOwned.filter((tier) => LADDER.includes(tier)).length,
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
    GOD_ATK: snapshot.maxAtk >= 9_900 ? 1 : 0,
    GOD_DEF: snapshot.maxDef >= 9_500 ? 1 : 0,
    TRADES_1: snapshot.tradesAccepted,
    TRADES_5: snapshot.tradesAccepted,
    TRADES_25: snapshot.tradesAccepted,
    TRADES_100: snapshot.tradesAccepted,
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
  const detailByCode: Partial<Record<string, string | null>> = {
    FULL_LADDER: ladderDetail(snapshot.tiersOwned),
    CATEGORY_HOARDER: categoryDetail(snapshot),
  };

  return ACHIEVEMENTS.map((def) =>
    entry(
      def,
      progressByCode[def.code] ?? (reached.has(def.code) ? 1 : 0),
      reached,
      claimedCodes,
      detailByCode[def.code] ?? null,
    ),
  );
}

interface AuctionTotalsRow {
  sold: number;
  won: number;
  legendarySold: number;
  legendaryWon: number;
  snipeWon: boolean;
}

/** A player's cards of one rarity. */
interface CardTotalsRow {
  rarity: string;
  total: number;
  favorites: number;
  maxAtk: number;
  maxDef: number;
  hasDuplicate: boolean;
}

/**
 * Gather one user's snapshot in a handful of read queries. Card counts are
 * aggregated in SQL, so a 100,000-card collection costs the same few rows
 * as a 10-card one. `onlyOpen` leaves out what can no longer change which
 * achievements are ready, for the menu badge.
 */
export async function collectSnapshot(
  userId: string,
  { onlyOpen = false }: { onlyOpen?: boolean } = {},
): Promise<AchievementSnapshot | null> {
  const [user, unlocked] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { coins: true } }),
    prisma.userAchievement.findMany({
      where: { userId },
      select: { claimedAt: true, achievement: { select: { code: true } } },
    }),
  ]);
  if (!user) return null;
  // The one read that goes through every subject of every card. Counting what is ready to claim
  // has no use for it once its only goal is reached.
  const skipCategories =
    onlyOpen && unlocked.some((row) => row.achievement.code === 'CATEGORY_HOARDER');

  const [cardTotals, topCategory, tradesAccepted, battleRecord, auctionTotals] = await Promise.all([
    prisma.$queryRaw<CardTotalsRow[]>(Prisma.sql`
      SELECT c."rarity"::text AS "rarity",
        sum(owned."copies")::int AS "total",
        sum(owned."favorites")::int AS "favorites",
        coalesce(max(c."atk"), 0)::int AS "maxAtk",
        coalesce(max(c."def"), 0)::int AS "maxDef",
        (max(owned."copies") > 1) AS "hasDuplicate"
      FROM (
        SELECT "cardId", count(*) AS "copies",
          count(*) FILTER (WHERE "isFavorite") AS "favorites"
        FROM "user_cards" WHERE "userId" = ${userId} GROUP BY "cardId"
      ) owned
      JOIN "cards" c ON c."id" = owned."cardId"
      GROUP BY c."rarity"`),
    // Grouped the way categoryKeys fold them, keeping one written name to show.
    // Housekeeping and stub categories are not subjects, so they don't count. They are
    // checked from the most shared name down, stopping at the first real one: checking every
    // name first took 95% of the time of this read (OFFSET 0 keeps that order).
    skipCategories
      ? []
      : prisma.$queryRaw<{ name: string; count: number }[]>(Prisma.sql`
      SELECT ranked."name", ranked."count"
      FROM (
        SELECT min(btrim(k."name")) AS "name", sum(owned."copies")::int AS "count"
        FROM (
          SELECT "cardId", count(*) AS "copies" FROM "user_cards"
          WHERE "userId" = ${userId} GROUP BY "cardId"
        ) owned
        JOIN "cards" c ON c."id" = owned."cardId"
        CROSS JOIN LATERAL unnest(c."categories") AS k("name")
        GROUP BY lower(btrim(k."name"))
        ORDER BY 2 DESC, 1
        OFFSET 0
      ) ranked
      WHERE ranked."name" <> ''
        AND ranked."name" !~* ${MAINTENANCE_CATEGORY_PATTERN}
        AND ranked."name" !~* '\\mstubs?\\M'
      LIMIT 1`),
    prisma.trade.count({
      where: { status: 'ACCEPTED', OR: [{ senderId: userId }, { receiverId: userId }] },
    }),
    // Battle wins, on the same terms as their points.
    collectBattleRecord(userId),
    prisma.$queryRaw<AuctionTotalsRow[]>(Prisma.sql`
      SELECT
        count(*) FILTER (WHERE a."sellerId" = ${userId})::int AS "sold",
        count(*) FILTER (WHERE a."highestBidderId" = ${userId})::int AS "won",
        count(*) FILTER (WHERE a."sellerId" = ${userId} AND c."rarity" = 'LEGENDARY')::int
          AS "legendarySold",
        count(*) FILTER (WHERE a."highestBidderId" = ${userId} AND c."rarity" = 'LEGENDARY')::int
          AS "legendaryWon",
        coalesce(bool_or(a."highestBidderId" = ${userId} AND a."startingBid" > 0
          AND a."currentBid"::bigint > a."startingBid"::bigint * 5), false) AS "snipeWon"
      FROM "auctions" a
      JOIN "cards" c ON c."id" = a."cardId"
      WHERE (a."sellerId" = ${userId} OR a."highestBidderId" = ${userId})
        AND a."status" IN ('SOLD', 'COMPLETED')`),
  ]);

  const countByRarity: Partial<Record<string, number>> = {};
  for (const row of cardTotals) countByRarity[row.rarity] = row.total;
  const sum = (pick: (row: CardTotalsRow) => number) =>
    cardTotals.reduce((total, row) => total + pick(row), 0);
  const best = (pick: (row: CardTotalsRow) => number) => Math.max(0, ...cardTotals.map(pick));
  const auctions = auctionTotals[0];

  return {
    coins: user.coins,
    totalCards: sum((row) => row.total),
    countByRarity,
    favorites: sum((row) => row.favorites),
    maxAtk: best((row) => row.maxAtk),
    maxDef: best((row) => row.maxDef),
    tiersOwned: Object.keys(countByRarity),
    maxSharedCategory: topCategory[0]?.count ?? 0,
    topCategoryName: topCategory[0]?.name ?? null,
    hasDuplicate: cardTotals.some((row) => row.hasDuplicate),
    tradesAccepted,
    duelWins: battleRecord.wins,
    recentDuels: battleRecord.recent,
    auctionsSold: auctions?.sold ?? 0,
    auctionsWon: auctions?.won ?? 0,
    legendarySold: auctions?.legendarySold ?? 0,
    legendaryWon: auctions?.legendaryWon ?? 0,
    snipeWon: auctions?.snipeWon === true,
    unlockedCodes: unlocked.map((row) => row.achievement.code),
    claimedCodes: unlocked
      .filter((row) => row.claimedAt !== null)
      .map((row) => row.achievement.code),
  };
}

type Tx = Prisma.TransactionClient;

/**
 * Write the unlock row of every goal the player has just been seen reaching,
 * unclaimed, so the reward stays theirs even if the number drops later.
 * Writes nothing (and opens no transaction) when nothing is new.
 */
export async function lockInReached(userId: string, entries: readonly ProgressEntry[]) {
  const fresh = entries
    .filter((item) => item.target !== null && item.progress >= item.target)
    .map((item) => achievementByCode(item.code))
    .filter((def): def is AchievementDefinition => def !== null);
  if (fresh.length === 0) return 0;
  return steadyTransaction(async (tx) => {
    const ids = await catalogueRowIds(tx, fresh);
    const created = await tx.userAchievement.createMany({
      data: ids.map((achievementId) => ({ userId, achievementId })),
      skipDuplicates: true,
    });
    return created.count;
  });
}

/** Entries that are reached but have no row yet (the only ones lock-in writes). */
function unrecorded(snapshot: AchievementSnapshot, entries: readonly ProgressEntry[]) {
  const rows = new Set(snapshot.unlockedCodes);
  return entries.filter((item) => item.unlocked && !rows.has(item.code));
}

/** Progress entries for the achievements page, with fresh unlocks recorded. */
export async function getAchievementProgress(
  userId: string,
  options?: { onlyOpen?: boolean },
): Promise<{ entries: ProgressEntry[] } | null> {
  const snapshot = await collectSnapshot(userId, options);
  if (!snapshot) return null;
  const entries = checkAchievements(snapshot);
  // Best effort: a failed write (say, two tabs racing on a brand-new
  // catalogue row) only delays the lock-in to the next look.
  await lockInReached(userId, unrecorded(snapshot, entries)).catch((error: unknown) => {
    console.error('[achievements] lock-in failed:', error);
  });
  return { entries };
}

/**
 * How many achievements are ready to claim, for the menu badge. Records
 * fresh unlocks on the way, so the bell can list them too.
 */
export async function countReadyAchievements(userId: string): Promise<number | null> {
  const progress = await getAchievementProgress(userId, { onlyOpen: true });
  if (!progress) return null;
  return progress.entries.filter((item) => item.unlocked && !item.claimed).length;
}

/**
 * Stamp one achievement as claimed inside a claim transaction. True only
 * when this call is the one that collected it: a new row written already
 * claimed, or an unclaimed row stamped now.
 */
async function claimInTx(tx: Tx, userId: string, def: AchievementDefinition, now: Date) {
  const achievementId = (await catalogueRowIds(tx, [def]))[0]!;
  // Skipping duplicates in SQL keeps the transaction alive: a caught
  // unique-constraint error would leave Postgres in an aborted transaction.
  const created = await tx.userAchievement.createMany({
    data: [{ userId, achievementId, unlockedAt: now, claimedAt: now }],
    skipDuplicates: true,
  });
  if (created.count > 0) return true;
  const stamped = await tx.userAchievement.updateMany({
    where: { userId, achievementId, claimedAt: null },
    data: { claimedAt: now },
  });
  return stamped.count > 0;
}

export type ClaimAllResult =
  { kind: 'ok'; claimed: string[]; totalWB: number; coins: number } | { kind: 'not_found' };

/**
 * Claim every earned, unclaimed achievement in one atomic transaction.
 *
 * Thresholds are re-evaluated server-side (never trusted from the client).
 * An achievement a racing single claim already collected simply drops out
 * of the batch; only the ones this call stamped count toward the coins.
 */
export async function claimAllAchievements(userId: string): Promise<ClaimAllResult> {
  const snapshot = await collectSnapshot(userId);
  if (!snapshot) return { kind: 'not_found' } as const;

  const defs = checkAchievements(snapshot)
    .filter((item) => item.unlocked && !item.claimed && item.rewardWB > 0)
    .map((item) => achievementByCode(item.code))
    .filter((def): def is AchievementDefinition => def !== null);
  if (defs.length === 0) {
    return { kind: 'ok', claimed: [], totalWB: 0, coins: snapshot.coins } as const;
  }

  const now = new Date();
  const result = await steadyTransaction(async (tx) => {
    const claimed: string[] = [];
    let totalWB = 0;
    for (const def of defs) {
      if (!(await claimInTx(tx, userId, def, now))) continue;
      claimed.push(def.code);
      totalWB += def.rewardWB;
    }
    const updated = await tx.user.update({
      where: { id: userId },
      data: { coins: { increment: totalWB }, coinReason: coinReason('achievement') },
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
 * Claim one achievement's WikiCoins.
 *
 * The threshold is re-evaluated inside the claim (never trusted from the
 * client), then the catalogue upsert, claim stamp and coin credit land in
 * one transaction. A claim that finds the stamp already set pays nothing.
 */
export async function claimAchievement(userId: string, code: string): Promise<ClaimResult> {
  const def = achievementByCode(code);
  if (!def) return { kind: 'unknown_code' } as const;
  if (def.rewardWB <= 0) return { kind: 'not_claimable' } as const;

  const snapshot = await collectSnapshot(userId);
  if (!snapshot) return { kind: 'not_found' } as const;

  const progress = checkAchievements(snapshot).find((item) => item.code === code);
  if (!progress) return { kind: 'unknown_code' } as const;
  if (progress.claimed) return { kind: 'already_claimed' } as const;
  if (!progress.unlocked) return { kind: 'not_earned' } as const;

  const coins = await steadyTransaction(async (tx) => {
    if (!(await claimInTx(tx, userId, def, new Date()))) return null;
    const updated = await tx.user.update({
      where: { id: userId },
      data: { coins: { increment: def.rewardWB }, coinReason: coinReason('achievement', def.code) },
      select: { coins: true },
    });
    return updated.coins;
  });
  if (coins === null) return { kind: 'already_claimed' } as const;
  return { kind: 'ok', code, rewardWB: def.rewardWB, coins } as const;
}
