/**
 * lib/duels.ts
 * ---------------------------------------------------------------------------
 * Card-duel combat math and quiz generation.
 *
 * Pure module — no I/O, no database — so the entire combat model is
 * unit-testable. It answers two questions:
 *
 *   1. Given two cards and a seeded RNG, what 3 quiz questions get asked?
 *   2. Given stats and quiz scores, who won and by how much?
 *
 * ## Trust model
 *
 * The client never computes anything. The match route issues questions
 * *without* answers, stores the keyed quiz on the Duel row, and the submit
 * route grades against the stored key. Shuffling uses an injected RNG so
 * tests can pin exact layouts with a stub.
 */

import { rarityRank, type RarityTier } from './scoring';

/** Sentinel opponent id for bot duels. A plain string, not a User row. */
export const BOT_ID = 'BOT';

/** Minimum card data needed to stage a duel or write a question. */
export interface DuelCard {
  displayTitle: string;
  atk: number;
  def: number;
  rarity: RarityTier;
  pageviews: number;
}

/** One issued quiz question, answers included (server-side only). */
export interface QuizQuestion {
  id: string;
  prompt: string;
  options: [string, string, string];
  /** Index into `options`. Never sent to the client before submission. */
  answerIndex: 0 | 1 | 2;
}

/** Quiz question as the client sees it: no answer key. */
export type PublicQuizQuestion = Omit<QuizQuestion, 'answerIndex'>;

/** Each correct answer multiplies attack by this much (additive, not compounding). */
export const QUIZ_BOOST_PER_CORRECT = 0.2;

/** Flat score points per correct answer, so the quiz always matters. */
export const QUIZ_DIRECT_POINTS = 10;

/** Coins minted to the winner: base plus a bounty per rarity rank of the loser. */
export const DUEL_WINNER_BASE_COINS = 40;
export const DUEL_WINNER_BOUNTY_PER_RANK = 20;

/** Consolation for the loser, and each side on a draw. */
export const DUEL_LOSER_COINS = 10;
export const DUEL_DRAW_COINS = 20;

export type DuelWinner = 'challenger' | 'opponent' | 'draw';

export interface DuelResolution {
  challengerScore: number;
  opponentScore: number;
  challengerCorrect: number;
  opponentCorrect: number;
  winner: DuelWinner;
}

/** Attack after the quiz boost. Rounds to keep scores integral. */
export function effectiveAttack(atk: number, correctAnswers: number): number {
  return Math.round(atk * (1 + QUIZ_BOOST_PER_CORRECT * correctAnswers));
}

/**
 * Grade submitted answers against the stored key.
 *
 * Out-of-range or non-integer answers score as wrong rather than throwing:
 * the route rejects malformed bodies with 400 first, so anything reaching
 * here is merely a wrong guess, not a protocol violation.
 */
export function gradeQuiz(questions: readonly QuizQuestion[], answers: readonly unknown[]): number {
  let correct = 0;
  for (let i = 0; i < questions.length; i += 1) {
    const question = questions[i];
    const answer = answers[i];
    if (
      question &&
      Number.isInteger(answer) &&
      (answer as number) >= 0 &&
      (answer as number) <= 2 &&
      answer === question.answerIndex
    ) {
      correct += 1;
    }
  }
  return correct;
}

export interface ResolveDuelInput {
  challengerAtk: number;
  challengerDef: number;
  challengerPower: number;
  opponentAtk: number;
  opponentDef: number;
  opponentPower: number;
  /** Correct answers out of 3 (challenger's quiz). */
  challengerCorrect: number;
  /** Correct answers out of 3 (opponent's quiz; 0 for bots). */
  opponentCorrect: number;
}

/**
 * Resolve one combat round.
 *
 * Each side's score is damage dealt (boosted attack minus enemy defence,
 * floored at zero) plus direct quiz points. Ties break on card power, then
 * stand as a draw — a draw must be representable because identical cards
 * can legitimately meet.
 */
export function resolveDuel(input: ResolveDuelInput): DuelResolution {
  const challengerScore =
    Math.max(0, effectiveAttack(input.challengerAtk, input.challengerCorrect) - input.opponentDef) +
    QUIZ_DIRECT_POINTS * input.challengerCorrect;
  const opponentScore =
    Math.max(0, effectiveAttack(input.opponentAtk, input.opponentCorrect) - input.challengerDef) +
    QUIZ_DIRECT_POINTS * input.opponentCorrect;

  let winner: DuelWinner = 'draw';
  if (challengerScore > opponentScore) winner = 'challenger';
  else if (opponentScore > challengerScore) winner = 'opponent';
  else if (input.challengerPower > input.opponentPower) winner = 'challenger';
  else if (input.opponentPower > input.challengerPower) winner = 'opponent';

  return {
    challengerScore,
    opponentScore,
    challengerCorrect: input.challengerCorrect,
    opponentCorrect: input.opponentCorrect,
    winner,
  };
}

export interface DuelRewards {
  winnerCoins: number;
  loserCoins: number;
}

/**
 * Coin rewards for a finished duel.
 *
 * Beating a Legendary pays more than beating a Common — the bounty scales
 * with the *loser's* card rank, so hunting strong opponents is profitable.
 * On a draw both sides get the draw purse. Rewards are minted, never
 * transferred: PvP costs the opponent nothing.
 */
export function duelRewards(winner: DuelWinner, loserRarity: RarityTier): DuelRewards {
  if (winner === 'draw') {
    return { winnerCoins: DUEL_DRAW_COINS, loserCoins: DUEL_DRAW_COINS };
  }
  return {
    winnerCoins: DUEL_WINNER_BASE_COINS + DUEL_WINNER_BOUNTY_PER_RANK * rarityRank(loserRarity),
    loserCoins: DUEL_LOSER_COINS,
  };
}

// ---------------------------------------------------------------------------
// Quiz generation
// ---------------------------------------------------------------------------

const TIE_LABEL = 'Exactly tied';

type StatKey = 'atk' | 'def' | 'pageviews';

interface QuestionSpec {
  id: string;
  prompt: (challenger: string, opponent: string) => string;
  stat: StatKey;
}

/**
 * The three question templates. All compare the two fielded cards, so every
 * question is answerable from public card data and verifiable server-side —
 * no LLM, no stored trivia bank, nothing to poison.
 */
const QUESTION_SPECS: readonly QuestionSpec[] = [
  {
    id: 'higher-atk',
    prompt: () => 'Which card has the higher Attack (ATK)?',
    stat: 'atk',
  },
  {
    id: 'higher-def',
    prompt: () => 'Which card has the higher Defense (DEF)?',
    stat: 'def',
  },
  {
    id: 'more-readers',
    prompt: () => 'Which article drew more readers in the last 30 days?',
    stat: 'pageviews',
  },
];

/**
 * Build the 3-question quiz for a duel.
 *
 * Option order is shuffled with the injected RNG; the answer key follows the
 * shuffle. Callers pass `Math.random` in production and a stub in tests.
 * When both cards share a display title (same article fielded on both sides),
 * options are disambiguated with owner tags so the question stays answerable.
 */
export function generateQuiz(
  challenger: DuelCard,
  opponent: DuelCard,
  random: () => number,
): QuizQuestion[] {
  const sameTitle = challenger.displayTitle === opponent.displayTitle;
  const challengerLabel = sameTitle
    ? `${challenger.displayTitle} (your card)`
    : challenger.displayTitle;
  const opponentLabel = sameTitle
    ? `${opponent.displayTitle} (rival's card)`
    : opponent.displayTitle;

  return QUESTION_SPECS.map((spec) => {
    const challengerValue = challenger[spec.stat];
    const opponentValue = opponent[spec.stat];

    // Candidate options with their correctness resolved before shuffling.
    const candidates: Array<{ label: string; correct: boolean }> = [
      { label: challengerLabel, correct: challengerValue > opponentValue },
      { label: opponentLabel, correct: opponentValue > challengerValue },
      { label: TIE_LABEL, correct: challengerValue === opponentValue },
    ];

    // Fisher–Yates with the injected RNG.
    for (let i = candidates.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const left = candidates[i];
      const right = candidates[j];
      if (left && right) {
        candidates[i] = right;
        candidates[j] = left;
      }
    }

    const answerIndex = candidates.findIndex((candidate) => candidate.correct);
    return {
      id: spec.id,
      prompt: spec.prompt(challenger.displayTitle, opponent.displayTitle),
      options: [candidates[0]?.label ?? '', candidates[1]?.label ?? '', candidates[2]?.label ?? ''],
      answerIndex: (answerIndex < 0 ? 0 : answerIndex) as 0 | 1 | 2,
    };
  });
}

/** Strip answer keys before sending questions to the client. */
export function publicQuiz(questions: readonly QuizQuestion[]): PublicQuizQuestion[] {
  return questions.map(({ answerIndex: _answerIndex, ...rest }) => rest);
}

// ---------------------------------------------------------------------------
// Daily allowance helpers (pure mirrors of the atomic SQL guard)
// ---------------------------------------------------------------------------

/** Start of the UTC day containing `now` (ms epoch). */
export function startOfUtcDay(now: number = Date.now()): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Effective duel count after applying the daily reset.
 *
 * Mirrors the `CASE` in `consumeDuelAllowance`: a counter stamped before
 * today's UTC boundary reads as zero. Kept as a pure function so the reset
 * rule is unit-testable without a database.
 */
export function allowanceAfterReset(
  count: number,
  lastDuelDate: Date | string | null | undefined,
  now: number = Date.now(),
): number {
  if (lastDuelDate === null || lastDuelDate === undefined) return 0;
  const stamped =
    lastDuelDate instanceof Date ? lastDuelDate.getTime() : new Date(lastDuelDate).getTime();
  if (Number.isNaN(stamped)) return 0;
  return stamped < startOfUtcDay(now) ? 0 : Math.max(0, count);
}
