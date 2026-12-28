/**
 * lib/battles.ts
 * ---------------------------------------------------------------------------
 * Shared battle rules: how many questions a card asks, how much damage a quiz
 * lets through and when a 1v1 battle ends. Pure math, no I/O. The battle
 * itself is in `lib/wiki-battle.ts`.
 */

import type { RarityTier } from './scoring';

/**
 * Questions per turn, scaled by the attacking card's rarity (spec ladder).
 *
 * Common and Uncommon ask 1, then one more per tier up to 5 for Legendary.
 */
export const TACTICAL_QUESTIONS_PER_RARITY: Record<RarityTier, number> = {
  COMMON: 1,
  PC: 1,
  RARE: 2,
  SUPER_RARE: 3,
  ULTRA_RARE: 4,
  LEGENDARY: 5,
};

export function tacticalQuestionsForRarity(rarity: RarityTier): number {
  return TACTICAL_QUESTIONS_PER_RARITY[rarity] ?? 3;
}

/**
 * Pre-generated trivia kept per card, by rarity: about four or five turns'
 * worth, so a player meets new questions on a card for its next four or
 * five plays before any repeat. Commons are most of the catalogue, so their
 * pool stays small.
 */
export const TRIVIA_POOL_PER_RARITY: Record<RarityTier, number> = {
  COMMON: 5,
  PC: 5,
  RARE: 8,
  SUPER_RARE: 12,
  ULTRA_RARE: 16,
  LEGENDARY: 20,
};

export function triviaPoolForRarity(rarity: RarityTier): number {
  return TRIVIA_POOL_PER_RARITY[rarity] ?? 8;
}

/** One issued battle question, answer key included (server-side only). */
export interface BattleQuizQuestion {
  id: string;
  prompt: string;
  options: [string, string, string, string];
  /** Index into `options`. Never sent to the client before grading. */
  answerIndex: 0 | 1 | 2 | 3;
  /**
   * Why the answer is right, plus a related fact from the article; shown
   * after answering. Only generated trivia has one. It names the answer, so
   * it is withheld exactly like `answerIndex`.
   */
  explanation?: string;
}

/** Total damage is capped at ATK, irrespective of the quiz's rarity-based size. */
export function tacticalDamage(atk: number, wrongCount: number, questionCount: number): number {
  const safeAtk = Number.isFinite(atk) ? Math.max(0, Math.floor(atk)) : 0;
  const safeWrong = Number.isFinite(wrongCount) ? Math.max(0, Math.floor(wrongCount)) : 0;
  const total = Number.isFinite(questionCount) ? Math.max(0, Math.floor(questionCount)) : 0;
  return total === 0 ? 0 : Math.round(safeAtk * (Math.min(safeWrong, total) / total));
}

export type TacticalWinner = 'challenger' | 'opponent' | 'draw';

export interface TacticalEnd {
  over: boolean;
  winner: TacticalWinner | null;
}

/**
 * Decide whether a 1v1 battle has ended.
 *
 * Instant victory at zero HP (a double knockout compares the negatives -
 * equal means draw, otherwise the higher, i.e. less-negative, side wins...
 * in practice HP floors at zero, so simultaneous zeros are a draw). With
 * all six cards spent, compare HP remaining / starting HP, then raw HP,
 * then award an exact tie to the final turn's defender. Anything else plays on.
 */
export function evaluateTacticalEnd(input: {
  challengerHp: number;
  opponentHp: number;
  challengerUsed: number;
  opponentUsed: number;
  challengerMaxHp: number;
  opponentMaxHp: number;
  lastDefender: 'challenger' | 'opponent';
}): TacticalEnd {
  const { challengerHp, opponentHp, challengerUsed, opponentUsed } = input;
  if (challengerHp <= 0 || opponentHp <= 0) {
    if (challengerHp <= 0 && opponentHp <= 0) return { over: true, winner: 'draw' };
    return {
      over: true,
      winner: challengerHp <= 0 ? 'opponent' : 'challenger',
    };
  }
  if (challengerUsed >= 3 && opponentUsed >= 3) {
    // Cross-multiply integral HP instead of comparing rounded percentages.
    const challengerRatio = challengerHp * Math.max(1, input.opponentMaxHp);
    const opponentRatio = opponentHp * Math.max(1, input.challengerMaxHp);
    if (challengerRatio !== opponentRatio) {
      return { over: true, winner: challengerRatio > opponentRatio ? 'challenger' : 'opponent' };
    }
    if (challengerHp === opponentHp) return { over: true, winner: input.lastDefender };
    return { over: true, winner: challengerHp > opponentHp ? 'challenger' : 'opponent' };
  }
  return { over: false, winner: null };
}
