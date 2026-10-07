/**
 * lib/server/duels.ts
 * ---------------------------------------------------------------------------
 * Server-only duel support: daily allowance accounting, bot drafting, and
 * stored-quiz parsing.
 *
 * ## Atomic allowance consumption
 *
 * `consumeDuelAllowance` is a single `UPDATE ... RETURNING` statement with a
 * `CASE` that resets the counter when `lastDuelDate` predates today (UTC).
 * The read, the reset-or-increment and the limit check are the *same*
 * statement — the same reason the coin deduction in the purchase route is one
 * statement. Two concurrent match requests cannot both slip under the cap.
 */

import 'server-only';

import { computePower } from '@/lib/scoring';
import { allowanceAfterReset, startOfUtcDay, type QuizQuestion } from '@/lib/duels';
import { prisma } from '@/lib/prisma';

export interface DuelAllowance {
  allowed: boolean;
  /** Effective duels used today, after reset. */
  used: number;
  limit: number;
  /** UTC midnight when the window rolls over. */
  resetsAt: Date;
}

interface AllowanceRow {
  dailyDuelsCount: number;
}

/**
 * Consume one duel attempt if the player is under their daily cap.
 *
 * Returns the post-consumption state. When `allowed` is false nothing was
 * written. `limit` comes from `TIER_LIMITS.dailyDuels` (3 FREE / 20 PRO) and
 * is read by the caller from the user's tier — a stale tier here can at worst
 * grant one duel at the old tier's limit.
 */
export async function consumeDuelAllowance(userId: string, limit: number): Promise<DuelAllowance> {
  const todayStart = new Date(startOfUtcDay());
  const tomorrowStart = new Date(startOfUtcDay() + 86_400_000);

  const rows = await prisma.$queryRaw<AllowanceRow[]>`
    UPDATE "users"
    SET "dailyDuelsCount" = CASE
        WHEN "lastDuelDate" IS NULL OR "lastDuelDate" < ${todayStart} THEN 1
        ELSE "dailyDuelsCount" + 1
      END,
      "lastDuelDate" = NOW()
    WHERE "id" = ${userId}
      AND (
        "lastDuelDate" IS NULL
        OR "lastDuelDate" < ${todayStart}
        OR "dailyDuelsCount" < ${limit}
      )
    RETURNING "dailyDuelsCount"
  `;

  const used = rows[0]?.dailyDuelsCount ?? 0;
  if (rows.length === 0) {
    // Guard rejected the write: fetch the effective count for the message.
    // A separate read is fine here — nothing was consumed.
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { dailyDuelsCount: true, lastDuelDate: true },
    });
    return {
      allowed: false,
      used: allowanceAfterReset(user?.dailyDuelsCount ?? 0, user?.lastDuelDate ?? null),
      limit,
      resetsAt: tomorrowStart,
    };
  }

  return { allowed: true, used, limit, resetsAt: tomorrowStart };
}

/** Read-only view of the allowance, for UI display. No write. */
export async function readDuelAllowance(
  userId: string,
  limit: number,
): Promise<Omit<DuelAllowance, 'allowed'>> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { dailyDuelsCount: true, lastDuelDate: true },
  });
  return {
    used: allowanceAfterReset(user?.dailyDuelsCount ?? 0, user?.lastDuelDate ?? null),
    limit,
    resetsAt: new Date(startOfUtcDay() + 86_400_000),
  };
}

export interface BotCard {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  atk: number;
  def: number;
  rarity: 'COMMON' | 'PC' | 'RARE' | 'SUPER_RARE' | 'ULTRA_RARE' | 'LEGENDARY';
  imageUrl: string | null;
  pageviews: number;
}

/**
 * Draft a bot card: uniform random draw from the catalogue, excluding the
 * challenger's own card (a mirror match would make the quiz unanswerable —
 * every comparison would be "tied" by construction, which is incoherent
 * rather than interesting).
 *
 * No power-banding: a Common can draw a Legendary. The quiz boost and direct
 * points are the underdog's weapon, and the catalogue is small enough that
 * banding would starve the draw pool.
 */
export async function draftBotCard(excludeCardId: string): Promise<BotCard | null> {
  const catalogue = await prisma.card.findMany({
    where: { id: { not: excludeCardId } },
    select: {
      id: true,
      wikiTitle: true,
      displayTitle: true,
      atk: true,
      def: true,
      rarity: true,
      imageUrl: true,
      pageviews: true,
    },
  });
  if (catalogue.length === 0) return null;
  const pick = catalogue[Math.floor(Math.random() * catalogue.length)];
  return pick ?? null;
}

export interface ChampionCard extends BotCard {
  ownerId: string;
}

/**
 * Field a PvP opponent's champion: their highest-power owned card.
 *
 * Auto-fielded and fully disclosed on the VS screen. The opponent spends
 * nothing and risks nothing — rewards are minted — so no accept step or
 * consent is needed. Returns null when the opponent owns no cards.
 */
export async function draftChampionCard(opponentId: string): Promise<ChampionCard | null> {
  const owned = await prisma.userCard.findMany({
    where: { userId: opponentId },
    select: {
      card: {
        select: {
          id: true,
          wikiTitle: true,
          displayTitle: true,
          atk: true,
          def: true,
          rarity: true,
          imageUrl: true,
          pageviews: true,
        },
      },
    },
  });
  if (owned.length === 0) return null;

  let best = owned[0]?.card ?? null;
  let bestPower = best ? computePower(best.atk, best.def, best.rarity) : -Infinity;
  for (const row of owned) {
    const power = computePower(row.card.atk, row.card.def, row.card.rarity);
    if (power > bestPower) {
      best = row.card;
      bestPower = power;
    }
  }
  if (!best) return null;
  return { ...best, ownerId: opponentId };
}

/**
 * Parse the stored quiz key. Returns null when the row is corrupt — the
 * submit route treats that as a 500 (never guess, never default to all-wrong,
 * which would silently rob a player who answered correctly).
 */
export function parseStoredQuiz(value: unknown): QuizQuestion[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const questions: QuizQuestion[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return null;
    const { id, prompt, options, answerIndex } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || typeof prompt !== 'string') return null;
    if (
      !Array.isArray(options) ||
      options.length !== 3 ||
      options.some((o) => typeof o !== 'string')
    ) {
      return null;
    }
    if (answerIndex !== 0 && answerIndex !== 1 && answerIndex !== 2) return null;
    questions.push({
      id,
      prompt,
      options: [options[0] as string, options[1] as string, options[2] as string],
      answerIndex,
    });
  }
  return questions;
}
