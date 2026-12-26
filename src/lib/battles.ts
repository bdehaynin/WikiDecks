/**
 * lib/battles.ts
 * ---------------------------------------------------------------------------
 * Tactical 1v1 duels and multiplayer group battles: pure math.
 *
 * No I/O, no database. Two games share this file:
 *
 * - **Tactical duels.** 3v3 decks, HP = summed DEF, alternating turns from
 *   the accepter. The attacker fields an unused card, the defender answers
 *   that card's quiz, and the wrong-answer fraction scales the attacker's ATK.
 * - **Group battles.** Up to 15 players field one card each; cards run in
 *   random order and everybody answers every quiz simultaneously. Points
 *   scale with the card's rarity weight; placement scales the payout.
 *
 * Quizzes are 4-option MCQs generated from the *attacked* card's own
 * article data (title, stats, snippet, categories) - never an LLM, nothing
 * to poison, and gradable server-side from the stored key.
 */

import { duelRewards, maxRarity, type DuelRewards, type DuelWinner } from './duels';
import type { RarityTier } from './scoring';

// ---------------------------------------------------------------------------
// Tactical duels
// ---------------------------------------------------------------------------

/**
 * Questions per turn, scaled by the attacking card's rarity (spec ladder).
 *
 * Distinct from the bot-duel table in `lib/duels.ts`. Shared by tactical
 * duels, group rooms and Wiki Battle 1v1: Common and Uncommon ask 1, then
 * one more per tier up to 5 for Legendary.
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

/** Battle question as the client sees it: no answer key, no explanation. */
export type PublicBattleQuestion = Omit<BattleQuizQuestion, 'answerIndex' | 'explanation'>;

/** Minimal card data a battle quiz is built from. */
export interface BattleQuizCard {
  displayTitle: string;
  atk: number;
  def: number;
  pageviews: number;
  snippet?: string;
  categories?: readonly string[];
  rarity: RarityTier;
}

/** Strip answer keys before sending questions to the client. */
export function publicBattleQuiz(questions: readonly BattleQuizQuestion[]): PublicBattleQuestion[] {
  return questions.map(({ answerIndex: _answerIndex, explanation: _explanation, ...rest }) => rest);
}

/**
 * Grade submitted answers against the stored key. Out-of-range answers
 * score as wrong rather than throwing - the route rejects malformed bodies
 * first, so anything reaching here is a wrong guess, not a protocol error.
 */
export function gradeBattleQuiz(
  questions: readonly BattleQuizQuestion[],
  answers: readonly unknown[],
): number {
  let correct = 0;
  for (let i = 0; i < questions.length; i += 1) {
    const question = questions[i];
    const answer = answers[i];
    if (
      question &&
      Number.isInteger(answer) &&
      (answer as number) >= 0 &&
      (answer as number) <= 3 &&
      answer === question.answerIndex
    ) {
      correct += 1;
    }
  }
  return correct;
}

/** Starting HP: the summed DEF of the three fielded cards. */
export function tacticalStartingHp(defs: readonly number[]): number {
  return defs.reduce(
    (sum, def) => sum + (Number.isFinite(def) ? Math.max(0, Math.floor(def)) : 0),
    0,
  );
}

/** Total damage is capped at ATK, irrespective of the quiz's rarity-based size. */
export function tacticalDamage(atk: number, wrongCount: number, questionCount: number): number {
  const safeAtk = Number.isFinite(atk) ? Math.max(0, Math.floor(atk)) : 0;
  const safeWrong = Number.isFinite(wrongCount) ? Math.max(0, Math.floor(wrongCount)) : 0;
  const total = Number.isFinite(questionCount) ? Math.max(0, Math.floor(questionCount)) : 0;
  return total === 0 ? 0 : Math.round(safeAtk * (Math.min(safeWrong, total) / total));
}

/** HP after a quiz: ATK × wrong / total, rounded once and floored at zero. */
export function applyTacticalDamage(
  hp: number,
  atk: number,
  wrongCount: number,
  questionCount: number,
): number {
  const safeHp = Number.isFinite(hp) ? Math.max(0, hp) : 0;
  return Math.max(0, safeHp - tacticalDamage(atk, wrongCount, questionCount));
}

export type TacticalWinner = 'challenger' | 'opponent' | 'draw';

export interface TacticalEnd {
  over: boolean;
  winner: TacticalWinner | null;
}

/**
 * Decide whether a tactical duel has ended.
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

/**
 * Coin rewards for a finished tactical duel: the bot-duel purses, with the
 * bounty keyed off the rarest card on the losing side.
 */
export function tacticalRewards(
  winner: TacticalWinner,
  challengerRarities: readonly RarityTier[],
  opponentRarities: readonly RarityTier[],
): { challengerCoins: number; opponentCoins: number } {
  const duelWinner: DuelWinner = winner;
  if (winner === 'challenger') {
    const purse: DuelRewards = duelRewards(duelWinner, maxRarity(opponentRarities));
    return { challengerCoins: purse.winnerCoins, opponentCoins: purse.loserCoins };
  }
  if (winner === 'opponent') {
    const purse: DuelRewards = duelRewards(duelWinner, maxRarity(challengerRarities));
    return { challengerCoins: purse.loserCoins, opponentCoins: purse.winnerCoins };
  }
  return { challengerCoins: 20, opponentCoins: 20 };
}

// ---------------------------------------------------------------------------
// Battle quiz generation (4 options, single-card sourced)
// ---------------------------------------------------------------------------

const WORD_DECOYS = [
  'Atlas',
  'Beacon',
  'Chronicle',
  'Drift',
  'Ember',
  'Harbor',
  'Lantern',
  'Meadow',
  'Monolith',
  'Parable',
  'Riddle',
  'Sable',
  'Tome',
  'Umber',
  'Vigil',
  'Warden',
];

const CATEGORY_DECOYS = [
  'Ancient history',
  'Marine biology',
  'Quantum physics',
  'Renaissance art',
  'Volcanology',
  'Numismatics',
  'Cryptography',
  'Paleontology',
];

const BATTLE_STOPWORDS = new Set([
  'a',
  'about',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'has',
  'have',
  'in',
  'into',
  'is',
  'it',
  'its',
  'more',
  'most',
  'no',
  'not',
  'of',
  'on',
  'or',
  'other',
  'some',
  'than',
  'that',
  'the',
  'their',
  'this',
  'to',
  'was',
  'were',
  'what',
  'when',
  'which',
  'with',
]);

function battleWords(text: string, minLength: number): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const raw of text.split(/[^A-Za-z]+/)) {
    if (raw.length < minLength) continue;
    const lower = raw.toLowerCase();
    if (BATTLE_STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    words.push(raw);
  }
  return words;
}

/** Shuffle one answer with three wrong ones; the key follows the shuffle. */
function shuffleFour(
  answer: string,
  wrong: readonly [string, string, string],
  random: () => number,
): { options: [string, string, string, string]; answerIndex: 0 | 1 | 2 | 3 } {
  const candidates = [
    { label: answer, correct: true },
    { label: wrong[0] ?? '', correct: false },
    { label: wrong[1] ?? '', correct: false },
    { label: wrong[2] ?? '', correct: false },
  ];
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
    options: [
      candidates[0]?.label ?? '',
      candidates[1]?.label ?? '',
      candidates[2]?.label ?? '',
      candidates[3]?.label ?? '',
    ],
    answerIndex: (answerIndex < 0 ? 0 : answerIndex) as 0 | 1 | 2 | 3,
  };
}

/**
 * Three distractors, never equal to the answer (case-insensitive) and never a
 * word that is in `notIn`: for "which word appears in the title", a wrong
 * option taken from the title itself would be a second right answer. Decoys
 * closest in length to the answer come first, so the answer is not the odd one.
 */
function pickThreeDistractors(
  answer: string,
  pool: readonly string[],
  decoys: readonly string[],
  notIn = '',
): [string, string, string] {
  const lower = answer.toLowerCase();
  const banned = new Set(
    notIn
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter(Boolean),
  );
  const fits = (word: string) =>
    word.toLowerCase() !== lower &&
    !banned.has(word.toLowerCase()) &&
    !picked.some((taken) => taken.toLowerCase() === word.toLowerCase());
  const picked: string[] = [];
  for (const word of pool) {
    if (picked.length >= 3) break;
    if (fits(word)) picked.push(word);
  }
  const closest = [...decoys].sort(
    (a, b) => Math.abs(a.length - answer.length) - Math.abs(b.length - answer.length),
  );
  for (const word of closest) {
    if (picked.length >= 3) break;
    if (fits(word)) picked.push(word);
  }
  while (picked.length < 3) picked.push(`Option ${picked.length + 1}`);
  return [picked[0] as string, picked[1] as string, picked[2] as string];
}

/** Numeric distractors around a stat that stay non-negative and distinct. */
function statDistractors(value: number): [string, string, string] {
  const seen = new Set([value]);
  const out: string[] = [];
  for (const delta of [10, -10, 25, -25, 50, 5, -5, 100]) {
    if (out.length >= 3) break;
    const candidate = Math.max(0, value + delta);
    if (!seen.has(candidate)) {
      seen.add(candidate);
      out.push(String(candidate));
    }
  }
  while (out.length < 3) out.push(String(value + out.length + 101));
  return [out[0] as string, out[1] as string, out[2] as string];
}

/**
 * Build a card's battle quiz: up to `count` questions from a fixed-order
 * pool (title word, ATK, snippet word, DEF, category, readership), skipping
 * specs the card cannot supply. Title, both stats and readership are always
 * generatable, so every rarity count (max 5) is always satisfiable.
 */
export function generateBattleQuiz(
  card: BattleQuizCard,
  count: number,
  random: () => number,
): BattleQuizQuestion[] {
  const titleWords = battleWords(card.displayTitle, 3);
  const titleAnswer =
    [...titleWords].sort((a, b) => b.length - a.length || a.localeCompare(b))[0] ??
    card.displayTitle.trim() ??
    'Untitled';
  const snippetWords = battleWords(card.snippet ?? '', 5);
  const categories = (card.categories ?? []).filter((entry) => entry.trim().length > 0);

  const specs: Array<() => BattleQuizQuestion | null> = [
    () => {
      const { options, answerIndex } = shuffleFour(
        titleAnswer,
        // Wrong options from the summary, not the title: a title word is also a right answer.
        pickThreeDistractors(titleAnswer, snippetWords, WORD_DECOYS, card.displayTitle),
        random,
      );
      return {
        id: 'title-word',
        prompt: `Which word appears in the title of “${card.displayTitle}”?`,
        options,
        answerIndex,
      };
    },
    () => {
      const { options, answerIndex } = shuffleFour(
        String(card.atk),
        statDistractors(card.atk),
        random,
      );
      return {
        id: 'card-atk',
        prompt: `What is the Attack (ATK) of “${card.displayTitle}”?`,
        options,
        answerIndex,
      };
    },
    () => {
      const answer = snippetWords[0];
      if (!answer) return null;
      const { options, answerIndex } = shuffleFour(
        answer,
        // Wrong options must be absent from the summary: words from the title or the
        // categories sound like the subject, so the answer does not stand out.
        pickThreeDistractors(
          answer,
          [...battleWords(card.displayTitle, 5), ...battleWords(categories.join(' '), 5)],
          WORD_DECOYS,
          card.snippet ?? '',
        ),
        random,
      );
      return {
        id: 'snippet-word',
        prompt: `Which word appears in the article summary of “${card.displayTitle}”?`,
        options,
        answerIndex,
      };
    },
    () => {
      const { options, answerIndex } = shuffleFour(
        String(card.def),
        statDistractors(card.def),
        random,
      );
      return {
        id: 'card-def',
        prompt: `What is the Defense (DEF) of “${card.displayTitle}”?`,
        options,
        answerIndex,
      };
    },
    () => {
      const answer = categories[0]?.trim();
      if (!answer) return null;
      const { options, answerIndex } = shuffleFour(
        answer,
        // The card's other categories list it too: wrong options only from elsewhere.
        pickThreeDistractors(
          answer,
          [],
          CATEGORY_DECOYS.filter(
            (decoy) =>
              !categories.some((entry) => entry.trim().toLowerCase() === decoy.toLowerCase()),
          ),
        ),
        random,
      );
      return {
        id: 'article-category',
        prompt: `Which category lists the article “${card.displayTitle}”?`,
        options,
        answerIndex,
      };
    },
    () => {
      const { options, answerIndex } = shuffleFour(
        String(card.pageviews),
        statDistractors(card.pageviews),
        random,
      );
      return {
        id: 'article-readers',
        prompt: `About how many readers did “${card.displayTitle}” draw in 30 days?`,
        options,
        answerIndex,
      };
    },
  ];

  const questions: BattleQuizQuestion[] = [];
  for (const spec of specs) {
    if (questions.length >= Math.max(0, Math.floor(count))) break;
    const question = spec();
    if (question) questions.push(question);
  }
  return questions;
}

// ---------------------------------------------------------------------------
// Group battles
// ---------------------------------------------------------------------------

/** Maximum players in a room lobby. */
export const ROOM_MAX_PLAYERS = 15;

/** Minimum players to launch (host + one rival). */
export const ROOM_MIN_PLAYERS = 2;

/** Points per correct answer, before the rarity multiplier. */
export const BATTLE_CORRECT_POINTS = 10;

/**
 * Score weight per card tier: answering on a Legendary pays six times a
 * Common question.
 */
export const BATTLE_RARITY_WEIGHT: Record<RarityTier, number> = {
  COMMON: 1,
  PC: 2,
  RARE: 3,
  SUPER_RARE: 4,
  ULTRA_RARE: 5,
  LEGENDARY: 6,
};

export function rarityWeight(rarity: RarityTier): number {
  return BATTLE_RARITY_WEIGHT[rarity] ?? 1;
}

/** Points for one round: correct answers times the card's weight. */
export function battleRoundPoints(correct: number, rarity: RarityTier): number {
  return Math.max(0, Math.floor(correct)) * BATTLE_CORRECT_POINTS * rarityWeight(rarity);
}

/** Placement purses (1st/2nd/3rd); everyone else splits the entry purse. */
export const BATTLE_PLACEMENT_COINS = [150, 100, 50] as const;
export const BATTLE_PARTICIPATION_COINS = 10;

/** Coins for a placement (1-based). Zero-indexed outings pay participation. */
export function placementPayout(place: number): number {
  if (!Number.isInteger(place) || place < 1) return BATTLE_PARTICIPATION_COINS;
  return BATTLE_PLACEMENT_COINS[place - 1] ?? BATTLE_PARTICIPATION_COINS;
}

/** Room-code alphabet: unambiguous capitals and digits (no 0/O/1/I). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** `WK-XXXX` room code. Uniqueness is enforced by the caller (unique code). */
export function makeRoomCode(random: () => number = Math.random): string {
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    const index = Math.min(
      Math.floor(random() * ROOM_CODE_ALPHABET.length),
      ROOM_CODE_ALPHABET.length - 1,
    );
    suffix += ROOM_CODE_ALPHABET[index];
  }
  return `WK-${suffix}`;
}

/** Parse and normalise a player-typed room code (`wk 89a2` works). */
export function normaliseRoomCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const compact = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
  const match = /^WK([A-Z0-9]{4})$/.exec(compact);
  return match ? `WK-${match[1]}` : null;
}
