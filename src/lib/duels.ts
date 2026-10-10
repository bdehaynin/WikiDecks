/**
 * lib/duels.ts
 * ---------------------------------------------------------------------------
 * Card-duel combat math and quiz generation.
 *
 * Pure module - no I/O, no database - so the entire combat model is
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

import { computePower, rarityRank, type RarityTier } from './scoring';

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
 * stand as a draw - a draw must be representable because identical cards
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
 * Beating a Legendary pays more than beating a Common - the bounty scales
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
 * question is answerable from public card data and verifiable server-side -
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

    // Fisher-Yates with the injected RNG.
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

// ---------------------------------------------------------------------------
// 3v3 decks & rarity-scaled quizzes (WikiDecks rules)
// ---------------------------------------------------------------------------

/** Cards fielded per side: Card 1 vs Card 1, Card 2 vs Card 2, Card 3 vs Card 3. */
export const DECK_SIZE = 3;

export type DeckValidation =
  | { ok: true; ids: [string, string, string] }
  | { ok: false; reason: 'DECK_SIZE' | 'DECK_DUPLICATES' };

/**
 * Validate a deck reference list (copy ids or catalogue ids - the route
 * resolves them to owned copies afterwards).
 *
 * Exactly three non-empty, pairwise-distinct references. Shape only: whether
 * the caller owns them is a database question the route answers.
 */
export function validateDeck(ids: unknown): DeckValidation {
  if (!Array.isArray(ids) || ids.length !== DECK_SIZE) {
    return { ok: false, reason: 'DECK_SIZE' };
  }
  const clean = ids.filter(
    (entry): entry is string => typeof entry === 'string' && entry.length > 0,
  );
  if (clean.length !== DECK_SIZE) return { ok: false, reason: 'DECK_SIZE' };
  if (new Set(clean).size !== DECK_SIZE) return { ok: false, reason: 'DECK_DUPLICATES' };
  const [first, second, third] = clean;
  if (!first || !second || !third) return { ok: false, reason: 'DECK_SIZE' };
  return { ok: true, ids: [first, second, third] };
}

/**
 * Questions per round, scaled by the *challenger's* active card rarity.
 *
 * Rarer cards demand more trivia: a Legendary faces five questions while a
 * Common faces one. PC is the "Uncommon" step of the ladder.
 */
export const QUESTIONS_PER_RARITY: Record<RarityTier, number> = {
  COMMON: 1,
  PC: 2,
  RARE: 2,
  SUPER_RARE: 3,
  ULTRA_RARE: 4,
  LEGENDARY: 5,
  LEGENDARY_PLUS: 5,
};

export function questionsForRarity(rarity: RarityTier): number {
  return QUESTIONS_PER_RARITY[rarity] ?? 3;
}

/** A duelling card plus the article text the trivia is drawn from. */
export interface QuizCard extends DuelCard {
  /** Article summary. Optional so legacy callers keep compiling. */
  snippet?: string;
  /** Category names, `Category:` prefix stripped. */
  categories?: readonly string[];
}

const STOPWORDS = new Set([
  'a',
  'about',
  'after',
  'also',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'been',
  'between',
  'both',
  'by',
  'can',
  'do',
  'during',
  'each',
  'even',
  'for',
  'from',
  'had',
  'has',
  'have',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'like',
  'many',
  'more',
  'most',
  'much',
  'no',
  'not',
  'of',
  'often',
  'on',
  'only',
  'or',
  'other',
  'out',
  'over',
  'some',
  'such',
  'than',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'through',
  'to',
  'under',
  'up',
  'was',
  'well',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'will',
  'with',
  'would',
]);

/**
 * Distinctive words of a text: alphabetic runs of at least `minLength`,
 * de-duplicated case-insensitively, stopwords dropped, original casing kept.
 * Deterministic - no RNG - so the answer key never depends on draw order.
 */
export function significantWords(text: string, minLength: number): string[] {
  const seen = new Set<string>();
  const words: string[] = [];
  for (const raw of text.split(/[^A-Za-z]+/)) {
    if (raw.length < minLength) continue;
    const lower = raw.toLowerCase();
    if (STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    words.push(raw);
  }
  return words;
}

/** Wrong-but-plausible options when the opponent's text cannot supply them. */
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

/** Shuffle one correct answer with two wrong ones; the key follows. */
function shuffleOptions(
  answer: string,
  wrong: readonly [string, string],
  random: () => number,
): { options: [string, string, string]; answerIndex: 0 | 1 | 2 } {
  const candidates: Array<{ label: string; correct: boolean }> = [
    { label: answer, correct: true },
    { label: wrong[0] ?? '', correct: false },
    { label: wrong[1] ?? '', correct: false },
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
    options: [candidates[0]?.label ?? '', candidates[1]?.label ?? '', candidates[2]?.label ?? ''],
    answerIndex: (answerIndex < 0 ? 0 : answerIndex) as 0 | 1 | 2,
  };
}

/**
 * A 3-option comparison question (challenger value vs opponent value).
 *
 * Same candidate order and Fisher-Yates walk as `generateQuiz`, so the
 * legacy layouts it produces are identical - only factored out for reuse.
 */
function comparisonQuestion(
  id: string,
  prompt: string,
  challengerValue: number,
  opponentValue: number,
  challengerLabel: string,
  opponentLabel: string,
  random: () => number,
): QuizQuestion {
  const candidates: Array<{ label: string; correct: boolean }> = [
    { label: challengerLabel, correct: challengerValue > opponentValue },
    { label: opponentLabel, correct: opponentValue > challengerValue },
    { label: TIE_LABEL, correct: challengerValue === opponentValue },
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
    id,
    prompt,
    options: [candidates[0]?.label ?? '', candidates[1]?.label ?? '', candidates[2]?.label ?? ''],
    answerIndex: (answerIndex < 0 ? 0 : answerIndex) as 0 | 1 | 2,
  };
}

/** Pick two distractors that are never the answer (case-insensitive). */
function pickDistractors(
  answer: string,
  pool: readonly string[],
  decoys: readonly string[],
): [string, string] {
  const lower = answer.toLowerCase();
  const distinct = pool.filter((word) => word.toLowerCase() !== lower);
  const first = distinct[0] ?? decoys.find((word) => word.toLowerCase() !== lower) ?? 'Unknown';
  const second =
    distinct[1] ??
    decoys.find(
      (word) => word.toLowerCase() !== lower && word.toLowerCase() !== first.toLowerCase(),
    ) ??
    'Untitled';
  return [first, second];
}

/**
 * Build one round's quiz: `questionsForRarity(challenger.rarity)` questions
 * drawn from the two cards' article data.
 *
 * The candidate pool is fixed-order - title word, ATK, snippet word, DEF,
 * readers, category, power - and unavailable specs (empty snippet, no
 * categories) are skipped rather than faked. Title plus the four stat
 * comparisons are always generatable, so every rarity count (max 5) is
 * always satisfiable.
 */
export function generateRoundQuiz(
  challenger: QuizCard,
  opponent: QuizCard,
  random: () => number,
): QuizQuestion[] {
  const sameTitle = challenger.displayTitle === opponent.displayTitle;
  const challengerLabel = sameTitle
    ? `${challenger.displayTitle} (your card)`
    : challenger.displayTitle;
  const opponentLabel = sameTitle
    ? `${opponent.displayTitle} (rival's card)`
    : opponent.displayTitle;

  const titleWords = significantWords(challenger.displayTitle, 3);
  const titleAnswer = [...titleWords].sort((a, b) => b.length - a.length || a.localeCompare(b))[0];
  const snippetWords = significantWords(challenger.snippet ?? '', 5);
  const challengerCategories = (challenger.categories ?? []).filter(
    (category) => category.trim().length > 0,
  );
  const opponentCategories = (opponent.categories ?? []).filter(
    (category) => category.trim().length > 0,
  );

  const specs: Array<() => QuizQuestion | null> = [
    // 1. Title word - always available (falls back to the raw title).
    () => {
      const answer = titleAnswer ?? challenger.displayTitle.trim() ?? 'Untitled';
      const pool = significantWords(opponent.displayTitle, 3);
      const { options, answerIndex } = shuffleOptions(
        answer,
        pickDistractors(answer, pool, WORD_DECOYS),
        random,
      );
      return {
        id: 'title-word',
        prompt: `Which word appears in the title of “${challenger.displayTitle}”?`,
        options,
        answerIndex,
      };
    },
    // 2. Attack comparison.
    () =>
      comparisonQuestion(
        'higher-atk',
        'Which card has the higher Attack (ATK)?',
        challenger.atk,
        opponent.atk,
        challengerLabel,
        opponentLabel,
        random,
      ),
    // 3. Snippet word - skipped when the summary yields nothing quotable.
    () => {
      const answer = snippetWords[0];
      if (!answer) return null;
      const pool = significantWords(opponent.snippet ?? '', 5);
      const { options, answerIndex } = shuffleOptions(
        answer,
        pickDistractors(answer, pool, WORD_DECOYS),
        random,
      );
      return {
        id: 'snippet-word',
        prompt: `Which word appears in the article summary of “${challenger.displayTitle}”?`,
        options,
        answerIndex,
      };
    },
    // 4. Defence comparison.
    () =>
      comparisonQuestion(
        'higher-def',
        'Which card has the higher Defense (DEF)?',
        challenger.def,
        opponent.def,
        challengerLabel,
        opponentLabel,
        random,
      ),
    // 5. Readership comparison.
    () =>
      comparisonQuestion(
        'more-readers',
        'Which article drew more readers in the last 30 days?',
        challenger.pageviews,
        opponent.pageviews,
        challengerLabel,
        opponentLabel,
        random,
      ),
    // 6. Category - skipped without categories on the challenger's side.
    () => {
      const answer = challengerCategories[0]?.trim();
      if (!answer) return null;
      const { options, answerIndex } = shuffleOptions(
        answer,
        pickDistractors(answer, opponentCategories, CATEGORY_DECOYS),
        random,
      );
      return {
        id: 'article-category',
        prompt: `Which category lists the article “${challenger.displayTitle}”?`,
        options,
        answerIndex,
      };
    },
    // 7. Power comparison (ATK + DEF + rarity bonus).
    () =>
      comparisonQuestion(
        'higher-power',
        'Which card has the higher Power (ATK + DEF + rarity)?',
        computePower(challenger.atk, challenger.def, challenger.rarity),
        computePower(opponent.atk, opponent.def, opponent.rarity),
        challengerLabel,
        opponentLabel,
        random,
      ),
  ];

  const questions: QuizQuestion[] = [];
  for (const spec of specs) {
    if (questions.length >= questionsForRarity(challenger.rarity)) break;
    const question = spec();
    if (question) questions.push(question);
  }
  return questions;
}

export interface MatchResolution {
  rounds: DuelResolution[];
  challengerScore: number;
  opponentScore: number;
  challengerPower: number;
  opponentPower: number;
  winner: DuelWinner;
}

/**
 * Resolve a 3-round match.
 *
 * Each round resolves exactly like a legacy duel (boosted attack minus
 * defence plus direct quiz points); the team totals decide. Ties break on
 * summed card power, then stand as a draw.
 */
export function resolveMatch(rounds: readonly ResolveDuelInput[]): MatchResolution {
  const resolved = rounds.map((input) => resolveDuel(input));
  const challengerScore = resolved.reduce((sum, round) => sum + round.challengerScore, 0);
  const opponentScore = resolved.reduce((sum, round) => sum + round.opponentScore, 0);
  const challengerPower = rounds.reduce((sum, round) => sum + round.challengerPower, 0);
  const opponentPower = rounds.reduce((sum, round) => sum + round.opponentPower, 0);

  let winner: DuelWinner = 'draw';
  if (challengerScore > opponentScore) winner = 'challenger';
  else if (opponentScore > challengerScore) winner = 'opponent';
  else if (challengerPower > opponentPower) winner = 'challenger';
  else if (opponentPower > challengerPower) winner = 'opponent';

  return {
    rounds: resolved,
    challengerScore,
    opponentScore,
    challengerPower,
    opponentPower,
    winner,
  };
}

/** Rarest of a set (COMMON when empty) - the bounty scales with the victim. */
export function maxRarity(rarities: readonly RarityTier[]): RarityTier {
  let best: RarityTier = 'COMMON';
  for (const rarity of rarities) {
    if (rarityRank(rarity) > rarityRank(best)) best = rarity;
  }
  return best;
}

/**
 * Coin rewards for a finished match.
 *
 * Same purses as single duels; the winner's bounty keys off the rarest
 * card on the losing team, so toppling a Legendary-led deck pays.
 */
export function matchRewards(
  winner: DuelWinner,
  opponentRarities: readonly RarityTier[],
): DuelRewards {
  return duelRewards(winner, maxRarity(opponentRarities));
}
