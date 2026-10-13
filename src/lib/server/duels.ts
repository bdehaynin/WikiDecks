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
 * statement - the same reason the coin deduction in the purchase route is one
 * statement. Two concurrent match requests cannot both slip under the cap.
 */

import 'server-only';

import { computePower, type RarityTier } from '@/lib/scoring';
import { DECK_SIZE } from '@/lib/duels';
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
 * is read by the caller from the user's tier - a stale tier here can at worst
 * grant one duel at the old tier's limit.
 */
export async function consumeDuelAllowance(
  userId: string,
  limit: number,
  db: Pick<typeof prisma, '$queryRaw' | 'user'> = prisma,
): Promise<DuelAllowance> {
  const todayStart = new Date(startOfUtcDay());
  const tomorrowStart = new Date(startOfUtcDay() + 86_400_000);

  const rows = await db.$queryRaw<AllowanceRow[]>`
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
    // A separate read is fine here - nothing was consumed.
    const user = await db.user.findUnique({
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
  snippet: string;
  categories: string[];
  atk: number;
  def: number;
  rarity: RarityTier;
  imageUrl: string | null;
  customImageUrl: string | null;
  pageviews: number;
}

/**
 * Draft a bot card: uniform random draw from the catalogue, excluding the
 * challenger's own card (a mirror match would make the quiz unanswerable -
 * every comparison would be "tied" by construction, which is incoherent
 * rather than interesting).
 *
 * No power-banding: a Common can draw a Legendary. The quiz boost and direct
 * points are the underdog's weapon, and the catalogue is small enough that
 * banding would starve the draw pool.
 */
/**
 * Draft a bot deck: uniform random draws from the catalogue, excluding the
 * challenger's cards and each other (a mirror match would make comparison
 * questions incoherent rather than interesting).
 *
 * No power-banding: a Common can draw a Legendary. The quiz boost and direct
 * points are the underdog's weapon, and the catalogue is small enough that
 * banding would starve the draw pool. Returns fewer than `size` when the
 * catalogue is too thin; the match route rejects short decks.
 */
export async function draftBotDeck(
  excludeCardIds: readonly string[],
  size: number = DECK_SIZE,
): Promise<BotCard[]> {
  const catalogue = await prisma.card.findMany({
    where: { id: { notIn: [...excludeCardIds] } },
    select: {
      id: true,
      wikiTitle: true,
      displayTitle: true,
      snippet: true,
      categories: true,
      atk: true,
      def: true,
      rarity: true,
      imageUrl: true,
      customImageUrl: true,
      pageviews: true,
    },
  });

  const pool = [...catalogue];
  const deck: BotCard[] = [];
  while (deck.length < size && pool.length > 0) {
    const index = Math.floor(Math.random() * pool.length);
    const pick = pool.splice(index, 1)[0];
    if (pick) deck.push(pick);
  }
  return deck;
}

export interface ChampionCard extends BotCard {
  ownerId: string;
}

/**
 * Field a PvP opponent's deck: their highest-power owned cards, strongest
 * leading.
 *
 * Auto-fielded and fully disclosed on the VS screen. The opponent spends
 * nothing and risks nothing - rewards are minted - so no accept step or
 * consent is needed. Returns fewer than `size` when the binder is thin; the
 * match route requires a full team of three.
 */
export async function draftChampionDeck(
  opponentId: string,
  size: number = DECK_SIZE,
): Promise<ChampionCard[]> {
  const owned = await prisma.userCard.findMany({
    where: { userId: opponentId },
    select: {
      card: {
        select: {
          id: true,
          wikiTitle: true,
          displayTitle: true,
          snippet: true,
          categories: true,
          atk: true,
          def: true,
          rarity: true,
          imageUrl: true,
          customImageUrl: true,
          pageviews: true,
        },
      },
    },
  });

  return owned
    .map((row) => ({
      ...row.card,
      ownerId: opponentId,
      power: computePower(row.card.atk, row.card.def, row.card.rarity),
    }))
    .sort((a, b) => b.power - a.power)
    .slice(0, size)
    .map(({ power: _power, ...card }) => card);
}

/**
 * Parse the stored quiz key. Returns null when the row is corrupt - the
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

/** One round inside the versioned match envelope stored on `Duel.quiz`. */
export interface StoredRound {
  challengerCardId: string;
  opponentCardId: string;
  questions: QuizQuestion[];
  result?: {
    challengerScore: number;
    opponentScore: number;
    challengerCorrect: number;
  };
}

/** Versioned envelope: round pairings plus each round's keyed questions. */
export interface StoredMatch {
  version: 2;
  rounds: StoredRound[];
}

function parseStoredRound(value: unknown): StoredRound | null {
  if (typeof value !== 'object' || value === null) return null;
  const { challengerCardId, opponentCardId, questions, result } = value as Record<string, unknown>;
  if (typeof challengerCardId !== 'string' || typeof opponentCardId !== 'string') return null;
  const parsed = parseStoredQuiz(questions);
  if (!parsed || parsed.length === 0) return null;
  if (result !== undefined) {
    if (typeof result !== 'object' || result === null) return null;
    const { challengerScore, opponentScore, challengerCorrect } = result as Record<string, unknown>;
    if (
      typeof challengerScore !== 'number' ||
      typeof opponentScore !== 'number' ||
      typeof challengerCorrect !== 'number'
    ) {
      return null;
    }
    return {
      challengerCardId,
      opponentCardId,
      questions: parsed,
      result: { challengerScore, opponentScore, challengerCorrect },
    };
  }
  return { challengerCardId, opponentCardId, questions: parsed };
}

/**
 * Parse the versioned match envelope. Returns null for legacy single-round
 * rows (a bare question array) and for corrupt payloads - the submit route
 * falls back to the legacy path for the former and 500s on the latter.
 */
export function parseStoredMatch(value: unknown): StoredMatch | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== 2 || !Array.isArray(record.rounds)) return null;
  const rounds: StoredRound[] = [];
  for (const entry of record.rounds) {
    const round = parseStoredRound(entry);
    if (!round) return null;
    rounds.push(round);
  }
  if (rounds.length !== DECK_SIZE) return null;
  return { version: 2, rounds };
}
