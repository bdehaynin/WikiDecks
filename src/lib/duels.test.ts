/**
 * lib/duels.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for duel combat math, quiz generation and allowance reset.
 *
 * Everything here is pure: no database, no network, no seeded catalogue.
 * The shuffle tests pin exact layouts with stub RNGs so they cannot flake.
 */

import { describe, expect, it } from 'vitest';

import {
  allowanceAfterReset,
  BOT_ID,
  duelRewards,
  DUEL_DRAW_COINS,
  DUEL_LOSER_COINS,
  DUEL_WINNER_BASE_COINS,
  DUEL_WINNER_BOUNTY_PER_RANK,
  effectiveAttack,
  generateQuiz,
  generateRoundQuiz,
  gradeQuiz,
  matchRewards,
  maxRarity,
  publicQuiz,
  QUIZ_BOOST_PER_CORRECT,
  QUIZ_DIRECT_POINTS,
  QUESTIONS_PER_RARITY,
  questionsForRarity,
  resolveDuel,
  resolveMatch,
  significantWords,
  startOfUtcDay,
  validateDeck,
  type DuelCard,
  type QuizCard,
  type QuizQuestion,
} from './duels';

const CHALLENGER: DuelCard = {
  displayTitle: 'Ada Lovelace',
  atk: 120,
  def: 80,
  rarity: 'RARE',
  pageviews: 50_000,
};

const OPPONENT: DuelCard = {
  displayTitle: 'Alan Turing',
  atk: 100,
  def: 90,
  rarity: 'SUPER_RARE',
  pageviews: 200_000,
};

// ---------------------------------------------------------------------------
// Attack boost and grading
// ---------------------------------------------------------------------------

describe('effectiveAttack', () => {
  it('leaves attack untouched with no correct answers', () => {
    expect(effectiveAttack(120, 0)).toBe(120);
  });

  it('adds 20% per correct answer', () => {
    expect(effectiveAttack(100, 1)).toBe(120);
    expect(effectiveAttack(100, 3)).toBe(160);
  });

  it('rounds to integral scores', () => {
    expect(Number.isInteger(effectiveAttack(77, 2))).toBe(true);
  });
});

describe('gradeQuiz', () => {
  const questions: QuizQuestion[] = [
    { id: 'a', prompt: 'p', options: ['x', 'y', 'z'], answerIndex: 2 },
    { id: 'b', prompt: 'p', options: ['x', 'y', 'z'], answerIndex: 0 },
    { id: 'c', prompt: 'p', options: ['x', 'y', 'z'], answerIndex: 1 },
  ];

  it('counts exact matches', () => {
    expect(gradeQuiz(questions, [2, 0, 1])).toBe(3);
    expect(gradeQuiz(questions, [2, 1, 1])).toBe(2);
    expect(gradeQuiz(questions, [0, 1, 2])).toBe(0);
  });

  it('scores malformed answers as wrong, never throws', () => {
    expect(gradeQuiz(questions, [2, 9, 1])).toBe(2);
    expect(gradeQuiz(questions, [2, 'x', 1])).toBe(2);
    expect(gradeQuiz(questions, [2])).toBe(1);
    expect(gradeQuiz(questions, [])).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

describe('resolveDuel', () => {
  const base = {
    challengerAtk: 120,
    challengerDef: 80,
    challengerPower: 300,
    opponentAtk: 100,
    opponentDef: 90,
    opponentPower: 280,
    challengerCorrect: 0,
    opponentCorrect: 0,
  };

  it('scores damage as boosted attack minus defence, floored at zero', () => {
    // 120 - 90 = 30 vs 100 - 80 = 20.
    const result = resolveDuel(base);
    expect(result.challengerScore).toBe(30);
    expect(result.opponentScore).toBe(20);
    expect(result.winner).toBe('challenger');
  });

  it('floors one-sided shutouts at zero instead of going negative', () => {
    const result = resolveDuel({ ...base, challengerAtk: 10, challengerCorrect: 0 });
    expect(result.challengerScore).toBe(0);
    expect(result.winner).toBe('opponent');
  });

  it('lets a perfect quiz swing an otherwise lost fight', () => {
    // Base: challenger loses 30 to 20... flip it: weak card, 3/3 quiz.
    const result = resolveDuel({
      ...base,
      challengerAtk: 60,
      challengerCorrect: 3,
      opponentCorrect: 0,
    });
    // effAtk = 60 * 1.6 = 96; 96 - 90 = 6 damage + 30 quiz = 36 vs 20.
    expect(result.challengerScore).toBe(36);
    expect(result.winner).toBe('challenger');
  });

  it('adds direct quiz points even when damage is zero on both sides', () => {
    const result = resolveDuel({
      ...base,
      challengerAtk: 10,
      opponentAtk: 10,
      challengerCorrect: 2,
      opponentCorrect: 1,
    });
    expect(result.challengerScore).toBe(2 * QUIZ_DIRECT_POINTS);
    expect(result.opponentScore).toBe(1 * QUIZ_DIRECT_POINTS);
    expect(result.winner).toBe('challenger');
  });

  it('breaks score ties on card power', () => {
    const tied = resolveDuel({
      ...base,
      challengerAtk: 100,
      opponentAtk: 100,
      challengerDef: 100,
      opponentDef: 100,
    });
    // Both score 0; challenger power 300 > 280.
    expect(tied.challengerScore).toBe(0);
    expect(tied.opponentScore).toBe(0);
    expect(tied.winner).toBe('challenger');
  });

  it('declares a draw when scores and power are identical', () => {
    const result = resolveDuel({
      ...base,
      challengerAtk: 100,
      opponentAtk: 100,
      challengerDef: 100,
      opponentDef: 100,
      challengerPower: 250,
      opponentPower: 250,
    });
    expect(result.winner).toBe('draw');
  });

  it('echoes the quiz tallies in the resolution', () => {
    const result = resolveDuel({ ...base, challengerCorrect: 1, opponentCorrect: 2 });
    expect(result.challengerCorrect).toBe(1);
    expect(result.opponentCorrect).toBe(2);
  });
});

describe('duelRewards', () => {
  it('pays base plus a bounty per loser rarity rank', () => {
    // RARE rank 2, LEGENDARY rank 5.
    expect(duelRewards('challenger', 'COMMON')).toEqual({
      winnerCoins: DUEL_WINNER_BASE_COINS,
      loserCoins: DUEL_LOSER_COINS,
    });
    expect(duelRewards('challenger', 'LEGENDARY').winnerCoins).toBe(
      DUEL_WINNER_BASE_COINS + DUEL_WINNER_BOUNTY_PER_RANK * 5,
    );
    expect(duelRewards('opponent', 'RARE').winnerCoins).toBe(
      DUEL_WINNER_BASE_COINS + DUEL_WINNER_BOUNTY_PER_RANK * 2,
    );
  });

  it('pays the draw purse to both sides', () => {
    expect(duelRewards('draw', 'LEGENDARY')).toEqual({
      winnerCoins: DUEL_DRAW_COINS,
      loserCoins: DUEL_DRAW_COINS,
    });
  });
});

// ---------------------------------------------------------------------------
// Quiz generation
// ---------------------------------------------------------------------------

/** Recompute the expected answer label straight from card stats. */
function expectedAnswer(
  card: DuelCard,
  rival: DuelCard,
  stat: 'atk' | 'def' | 'pageviews',
): string {
  if (card[stat] > rival[stat]) return card.displayTitle;
  if (rival[stat] > card[stat]) return rival.displayTitle;
  return 'Exactly tied';
}

describe('generateQuiz', () => {
  it('issues exactly the three documented questions', () => {
    const quiz = generateQuiz(CHALLENGER, OPPONENT, () => 0.5);
    expect(quiz.map((question) => question.id)).toEqual([
      'higher-atk',
      'higher-def',
      'more-readers',
    ]);
  });

  it('keys every answer to the true stat comparison', () => {
    const quiz = generateQuiz(CHALLENGER, OPPONENT, () => 0.42);
    const stats = ['atk', 'def', 'pageviews'] as const;
    quiz.forEach((question, index) => {
      const stat = stats[index];
      if (!stat) throw new Error('unreachable');
      const expected = expectedAnswer(CHALLENGER, OPPONENT, stat);
      // Disambiguation only kicks in on identical titles; these differ.
      expect(question.options[question.answerIndex]).toBe(expected);
    });
  });

  it('pins exact layouts with stub RNGs', () => {
    // random() ~ 1: Fisher-Yates never swaps, options stay in field order.
    const ordered = generateQuiz(CHALLENGER, OPPONENT, () => 0.99999);
    expect(ordered[0]?.options).toEqual(['Ada Lovelace', 'Alan Turing', 'Exactly tied']);
    expect(ordered[0]?.answerIndex).toBe(0); // challenger ATK 120 > 100
    expect(ordered[1]?.answerIndex).toBe(1); // opponent DEF 90 > 80
    expect(ordered[2]?.answerIndex).toBe(1); // opponent readers 200k > 50k

    // random() = 0: deterministic rotation, key follows the shuffle.
    const rotated = generateQuiz(CHALLENGER, OPPONENT, () => 0);
    expect(rotated[0]?.options).toEqual(['Alan Turing', 'Exactly tied', 'Ada Lovelace']);
    expect(rotated[0]?.answerIndex).toBe(2);
  });

  it('answers ties with the tie option', () => {
    const mirror: DuelCard = { ...CHALLENGER, displayTitle: 'Ada Clone' };
    const quiz = generateQuiz(CHALLENGER, mirror, () => 0.99999);
    for (const question of quiz) {
      expect(question.options[question.answerIndex]).toBe('Exactly tied');
    }
  });

  it('disambiguates identical titles with owner tags', () => {
    const same: DuelCard = { ...OPPONENT, displayTitle: CHALLENGER.displayTitle };
    const quiz = generateQuiz(CHALLENGER, same, () => 0.99999);
    expect(quiz[0]?.options).toEqual([
      'Ada Lovelace (your card)',
      `Ada Lovelace (rival's card)`,
      'Exactly tied',
    ]);
  });
});

describe('publicQuiz', () => {
  it('strips answer keys and nothing else', () => {
    const quiz = generateQuiz(CHALLENGER, OPPONENT, () => 0.5);
    const pub = publicQuiz(quiz);
    expect(pub).toHaveLength(3);
    for (const question of pub) {
      expect('answerIndex' in question).toBe(false);
      expect(question.options).toHaveLength(3);
    }
  });
});

// ---------------------------------------------------------------------------
// Allowance reset
// ---------------------------------------------------------------------------

describe('startOfUtcDay', () => {
  it('truncates to UTC midnight', () => {
    const evening = Date.UTC(2026, 9, 7, 22, 8, 22);
    expect(startOfUtcDay(evening)).toBe(Date.UTC(2026, 9, 7));
    // Already midnight stays put.
    expect(startOfUtcDay(Date.UTC(2026, 9, 7))).toBe(Date.UTC(2026, 9, 7));
  });
});

describe('allowanceAfterReset', () => {
  // Fixed "now": 2026-10-07T12:00:00Z.
  const NOW = Date.UTC(2026, 9, 7, 12);

  it('reads zero for first-timers and garbage', () => {
    expect(allowanceAfterReset(0, null, NOW)).toBe(0);
    expect(allowanceAfterReset(5, undefined, NOW)).toBe(0);
    expect(allowanceAfterReset(5, 'garbage', NOW)).toBe(0);
  });

  it('keeps same-day counts intact', () => {
    const thisMorning = new Date(Date.UTC(2026, 9, 7, 8));
    expect(allowanceAfterReset(2, thisMorning, NOW)).toBe(2);
  });

  it('resets counts stamped before today UTC', () => {
    const lastNight = new Date(Date.UTC(2026, 9, 6, 23, 59));
    expect(allowanceAfterReset(3, lastNight, NOW)).toBe(0);
    expect(allowanceAfterReset(20, '2026-01-01T00:00:00Z', NOW)).toBe(0);
  });

  it('accepts string and Date stamps alike', () => {
    const stamp = new Date(Date.UTC(2026, 9, 7, 1));
    expect(allowanceAfterReset(1, stamp.toISOString(), NOW)).toBe(1);
  });
});

describe('BOT_ID', () => {
  it('is a non-empty sentinel distinct from cuid ids', () => {
    expect(BOT_ID).toBe('BOT');
  });
});

describe('quiz constants', () => {
  it('documents the documented boost', () => {
    expect(QUIZ_BOOST_PER_CORRECT).toBe(0.2);
    expect(QUIZ_DIRECT_POINTS).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// 3v3 decks & rarity-scaled quizzes
// ---------------------------------------------------------------------------

describe('validateDeck', () => {
  it('accepts exactly three distinct ids', () => {
    expect(validateDeck(['a', 'b', 'c'])).toEqual({ ok: true, ids: ['a', 'b', 'c'] });
  });

  it('rejects wrong sizes and non-arrays', () => {
    expect(validateDeck(['a', 'b'])).toEqual({ ok: false, reason: 'DECK_SIZE' });
    expect(validateDeck(['a', 'b', 'c', 'd'])).toEqual({ ok: false, reason: 'DECK_SIZE' });
    expect(validateDeck('abc')).toEqual({ ok: false, reason: 'DECK_SIZE' });
    expect(validateDeck([1, 2, 3])).toEqual({ ok: false, reason: 'DECK_SIZE' });
    expect(validateDeck(['a', '', 'c'])).toEqual({ ok: false, reason: 'DECK_SIZE' });
  });

  it('rejects repeated cards', () => {
    expect(validateDeck(['a', 'b', 'a'])).toEqual({ ok: false, reason: 'DECK_DUPLICATES' });
  });
});

describe('questionsForRarity', () => {
  it('scales the question count with the rarity ladder', () => {
    expect(QUESTIONS_PER_RARITY).toEqual({
      COMMON: 1,
      PC: 2,
      RARE: 2,
      SUPER_RARE: 3,
      ULTRA_RARE: 4,
      LEGENDARY: 5,
      LEGENDARY_PLUS: 5,
    });
    expect(questionsForRarity('COMMON')).toBe(1);
    expect(questionsForRarity('LEGENDARY')).toBe(5);
    expect(questionsForRarity('LEGENDARY_PLUS')).toBe(5);
  });
});

const RICH_CHALLENGER: QuizCard = {
  displayTitle: 'Ada Lovelace',
  atk: 120,
  def: 80,
  rarity: 'LEGENDARY',
  pageviews: 50_000,
  snippet: 'Ada Lovelace was an English mathematician and writer, known for her work on engines.',
  categories: ['English mathematicians', 'Women computer scientists'],
};

const RICH_OPPONENT: QuizCard = {
  displayTitle: 'Alan Turing',
  atk: 100,
  def: 90,
  rarity: 'RARE',
  pageviews: 200_000,
  snippet: 'Alan Turing was an English mathematician and logician, father of computation.',
  categories: ['English logicians', 'Cryptographers'],
};

describe('significantWords', () => {
  it('keeps distinctive words, drops stopwords and duplicates', () => {
    expect(significantWords('The cat and the Cat sat.', 3)).toEqual(['cat', 'sat']);
  });

  it('enforces the minimum length', () => {
    expect(significantWords('Ada Lovelace', 3)).toEqual(['Ada', 'Lovelace']);
    expect(significantWords('Ada Lovelace', 5)).toEqual(['Lovelace']);
  });
});

describe('generateRoundQuiz', () => {
  it('issues exactly the rarity-scaled count', () => {
    for (const [rarity, count] of Object.entries(QUESTIONS_PER_RARITY)) {
      const quiz = generateRoundQuiz(
        { ...RICH_CHALLENGER, rarity: rarity as keyof typeof QUESTIONS_PER_RARITY },
        RICH_OPPONENT,
        () => 0.5,
      );
      expect(quiz).toHaveLength(count);
    }
  });

  it('asks a single question for Commons', () => {
    const quiz = generateRoundQuiz(
      { ...RICH_CHALLENGER, rarity: 'COMMON' },
      RICH_OPPONENT,
      () => 0.5,
    );
    expect(quiz.map((question) => question.id)).toEqual(['title-word']);
  });

  it('keys every answer to the true data', () => {
    const quiz = generateRoundQuiz(RICH_CHALLENGER, RICH_OPPONENT, () => 0.42);
    for (const question of quiz) {
      const answer = question.options[question.answerIndex];
      if (question.id === 'higher-atk') expect(answer).toBe('Ada Lovelace');
      if (question.id === 'higher-def') expect(answer).toBe('Alan Turing');
      if (question.id === 'more-readers') expect(answer).toBe('Alan Turing');
      if (question.id === 'title-word') expect(answer).toBe('Lovelace');
      if (question.id === 'snippet-word') {
        expect('Ada Lovelace was an English mathematician'.toLowerCase()).toContain(
          (answer ?? '').toLowerCase(),
        );
      }
      if (question.id === 'article-category') {
        expect(['English mathematicians', 'Women computer scientists']).toContain(answer);
      }
    }
  });

  it('falls back to stat questions when text data is missing', () => {
    const bare: QuizCard = {
      displayTitle: 'X',
      atk: 10,
      def: 10,
      rarity: 'LEGENDARY',
      pageviews: 5,
      snippet: '',
      categories: [],
    };
    const quiz = generateRoundQuiz(bare, { ...RICH_OPPONENT, categories: [] }, () => 0.5);
    // Title + 4 stat comparisons always cover the maximum of 5.
    expect(quiz).toHaveLength(5);
    expect(quiz.map((question) => question.id)).toEqual([
      'title-word',
      'higher-atk',
      'higher-def',
      'more-readers',
      'higher-power',
    ]);
  });

  it('pins exact layouts with stub RNGs', () => {
    const quiz = generateRoundQuiz(RICH_CHALLENGER, RICH_OPPONENT, () => 0.99999);
    // Challenger ATK 120 > 100, options unshuffled: challenger first.
    const atk = quiz.find((question) => question.id === 'higher-atk');
    expect(atk?.options).toEqual(['Ada Lovelace', 'Alan Turing', 'Exactly tied']);
    expect(atk?.answerIndex).toBe(0);
  });

  it('never leaks answer keys beyond answerIndex', () => {
    const quiz = generateRoundQuiz(RICH_CHALLENGER, RICH_OPPONENT, () => 0.5);
    for (const question of quiz) {
      expect(Object.keys(question).sort()).toEqual(['answerIndex', 'id', 'options', 'prompt']);
      expect(question.options).toHaveLength(3);
    }
  });
});

describe('resolveMatch', () => {
  const round = {
    challengerAtk: 120,
    challengerDef: 80,
    challengerPower: 300,
    opponentAtk: 100,
    opponentDef: 90,
    opponentPower: 280,
    challengerCorrect: 1,
    opponentCorrect: 0,
  };

  it('sums the three round scores', () => {
    const match = resolveMatch([round, round, round]);
    expect(match.rounds).toHaveLength(3);
    // Per round: 120*1.2-90 = 54 damage + 10 quiz = 64 vs 100-80 = 20.
    expect(match.challengerScore).toBe(64 * 3);
    expect(match.opponentScore).toBe(20 * 3);
    expect(match.winner).toBe('challenger');
  });

  it('lets a lost round stand inside a won match', () => {
    const lost = { ...round, challengerAtk: 10, challengerCorrect: 0 };
    const match = resolveMatch([round, round, lost]);
    expect(match.rounds[2]?.winner).toBe('opponent');
    expect(match.winner).toBe('challenger');
  });

  it('breaks total ties on summed power', () => {
    const tied = { ...round, challengerAtk: 10, opponentAtk: 10, challengerCorrect: 0 };
    const match = resolveMatch([tied, tied, tied]);
    // Both score 0 every round; challenger power 300 > 280.
    expect(match.challengerScore).toBe(0);
    expect(match.opponentScore).toBe(0);
    expect(match.winner).toBe('challenger');
  });

  it('declares a draw when totals and power match', () => {
    const mirror = {
      ...round,
      challengerAtk: 100,
      opponentAtk: 100,
      challengerDef: 100,
      opponentDef: 100,
      challengerPower: 250,
      opponentPower: 250,
      challengerCorrect: 0,
    };
    expect(resolveMatch([mirror, mirror, mirror]).winner).toBe('draw');
  });
});

describe('maxRarity and matchRewards', () => {
  it('picks the rarest of the set, COMMON when empty', () => {
    expect(maxRarity(['COMMON', 'RARE', 'PC'])).toBe('RARE');
    expect(maxRarity([])).toBe('COMMON');
    expect(maxRarity(['LEGENDARY', 'ULTRA_RARE'])).toBe('LEGENDARY');
  });

  it('bounties the winner off the rarest opposing card', () => {
    expect(matchRewards('challenger', ['COMMON', 'LEGENDARY'])).toEqual(
      duelRewards('challenger', 'LEGENDARY'),
    );
    expect(matchRewards('draw', ['LEGENDARY'])).toEqual(duelRewards('draw', 'LEGENDARY'));
  });
});
