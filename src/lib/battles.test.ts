/**
 * lib/battles.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the battle engine: HP math, turn damage, rarity question
 * counts, 4-option quiz shape and grading, end-of-duel evaluation, group
 * scoring/payouts and room-code handling.
 */

import { describe, expect, it } from 'vitest';

import {
  applyTacticalDamage,
  battleRoundPoints,
  BATTLE_RARITY_WEIGHT,
  evaluateTacticalEnd,
  generateBattleQuiz,
  gradeBattleQuiz,
  makeRoomCode,
  normaliseRoomCode,
  placementPayout,
  publicBattleQuiz,
  rarityWeight,
  ROOM_MAX_PLAYERS,
  tacticalQuestionsForRarity,
  tacticalRewards,
  tacticalStartingHp,
  tacticalDamage,
  type BattleQuizCard,
} from './battles';

const CARD: BattleQuizCard = {
  displayTitle: 'Ada Lovelace',
  atk: 80,
  def: 127,
  pageviews: 12400,
  snippet: 'English mathematician and writer known for analytical engines',
  categories: ['Computer scientists', 'Mathematicians'],
  rarity: 'RARE',
};

describe('tacticalQuestionsForRarity', () => {
  it('follows the ladder C1/PC1/R2/SR3/UR4/L5', () => {
    expect(tacticalQuestionsForRarity('COMMON')).toBe(1);
    expect(tacticalQuestionsForRarity('PC')).toBe(1);
    expect(tacticalQuestionsForRarity('RARE')).toBe(2);
    expect(tacticalQuestionsForRarity('SUPER_RARE')).toBe(3);
    expect(tacticalQuestionsForRarity('ULTRA_RARE')).toBe(4);
    expect(tacticalQuestionsForRarity('LEGENDARY')).toBe(5);
  });
});

describe('tacticalStartingHp', () => {
  it('sums deck DEF', () => {
    expect(tacticalStartingHp([100, 127, 55])).toBe(282);
    expect(tacticalStartingHp([])).toBe(0);
  });

  it('floors and clamps hostile stats', () => {
    expect(tacticalStartingHp([99.9, -10, NaN])).toBe(99);
  });
});

describe('applyTacticalDamage', () => {
  it('scales ATK by the wrong-answer fraction, floored at zero', () => {
    expect(applyTacticalDamage(500, 80, 2, 4)).toBe(460);
    expect(applyTacticalDamage(50, 80, 5, 5)).toBe(0);
    expect(applyTacticalDamage(300, 80, 0, 5)).toBe(300);
  });

  it('caps damage at ATK for every rarity and rounds only once', () => {
    for (const count of [1, 2, 3, 4, 5]) {
      expect(tacticalDamage(100, count, count)).toBe(100);
    }
    expect(tacticalDamage(100, 1, 3)).toBe(33);
    expect(tacticalDamage(100, 2, 3)).toBe(67);
    expect(tacticalDamage(100, 9, 3)).toBe(100);
    expect(tacticalDamage(100, 1, 0)).toBe(0);
    expect(tacticalDamage(NaN, 1, 3)).toBe(0);
  });
});

describe('generateBattleQuiz', () => {
  it('asks the rarity-count questions with four options each', () => {
    for (const [rarity, count] of [
      ['COMMON', 1],
      ['PC', 2],
      ['RARE', 3],
      ['SUPER_RARE', 4],
      ['LEGENDARY', 5],
    ] as const) {
      const quiz = generateBattleQuiz({ ...CARD, rarity }, 99, Math.random);
      expect(quiz.length).toBeLessThanOrEqual(6);
      const asked = generateBattleQuiz({ ...CARD, rarity }, count, Math.random);
      expect(asked).toHaveLength(count);
      for (const question of asked) {
        expect(question.options).toHaveLength(4);
        // The key always points at a real option.
        expect(question.options[question.answerIndex]).toBeTruthy();
      }
    }
  });

  it('is deterministic per RNG stream', () => {
    const first = generateBattleQuiz(CARD, 5, () => 0.5);
    const second = generateBattleQuiz(CARD, 5, () => 0.5);
    expect(second).toEqual(first);
  });

  it('strips answer keys for the client', () => {
    const quiz = generateBattleQuiz(CARD, 3, Math.random);
    const exposed = publicBattleQuiz(quiz);
    expect(exposed).toHaveLength(3);
    for (const question of exposed) {
      expect('answerIndex' in question).toBe(false);
    }
    // An explanation names the answer, so it is withheld too.
    const [withWhy] = publicBattleQuiz([{ ...quiz[0]!, explanation: 'Because.' }]);
    expect(withWhy).not.toHaveProperty('explanation');
  });
});

describe('gradeBattleQuiz', () => {
  it('counts exact key matches, wrongs otherwise', () => {
    const quiz = generateBattleQuiz(CARD, 3, () => 0.1);
    const key = quiz.map((question) => question.answerIndex);
    expect(gradeBattleQuiz(quiz, key)).toBe(3);
    expect(
      gradeBattleQuiz(
        quiz,
        key.map(() => 9),
      ),
    ).toBe(0);
    expect(gradeBattleQuiz(quiz, [])).toBe(0);
  });
});

describe('evaluateTacticalEnd', () => {
  const starting = { challengerMaxHp: 200, opponentMaxHp: 200, lastDefender: 'opponent' as const };
  it('declares instant victory at zero HP', () => {
    expect(
      evaluateTacticalEnd({
        ...starting,
        challengerHp: 0,
        opponentHp: 120,
        challengerUsed: 1,
        opponentUsed: 1,
      }),
    ).toEqual({ over: true, winner: 'opponent' });
    expect(
      evaluateTacticalEnd({
        ...starting,
        challengerHp: 50,
        opponentHp: 0,
        challengerUsed: 2,
        opponentUsed: 2,
      }),
    ).toEqual({ over: true, winner: 'challenger' });
  });

  it('calls simultaneous knockouts a draw', () => {
    expect(
      evaluateTacticalEnd({
        ...starting,
        challengerHp: 0,
        opponentHp: 0,
        challengerUsed: 2,
        opponentUsed: 2,
      }),
    ).toEqual({ over: true, winner: 'draw' });
  });

  it('compares remaining HP once all six cards are spent', () => {
    expect(
      evaluateTacticalEnd({
        ...starting,
        challengerHp: 90,
        opponentHp: 40,
        challengerUsed: 3,
        opponentUsed: 3,
      }),
    ).toEqual({ over: true, winner: 'challenger' });
    expect(
      evaluateTacticalEnd({
        ...starting,
        challengerHp: 40,
        opponentHp: 40,
        challengerUsed: 3,
        opponentUsed: 3,
      }),
    ).toEqual({ over: true, winner: 'opponent' });
  });

  it('uses remaining percentage before raw HP, then the final defender', () => {
    expect(
      evaluateTacticalEnd({
        ...starting,
        challengerMaxHp: 100,
        opponentMaxHp: 1000,
        challengerHp: 90,
        opponentHp: 100,
        challengerUsed: 3,
        opponentUsed: 3,
      }),
    ).toEqual({ over: true, winner: 'challenger' });
    expect(
      evaluateTacticalEnd({
        ...starting,
        challengerMaxHp: 100,
        opponentMaxHp: 200,
        challengerHp: 50,
        opponentHp: 100,
        challengerUsed: 3,
        opponentUsed: 3,
      }),
    ).toEqual({ over: true, winner: 'opponent' });
    expect(
      evaluateTacticalEnd({
        ...starting,
        lastDefender: 'challenger',
        challengerHp: 40,
        opponentHp: 40,
        challengerUsed: 3,
        opponentUsed: 3,
      }),
    ).toEqual({ over: true, winner: 'challenger' });
  });

  it('plays on mid-duel', () => {
    expect(
      evaluateTacticalEnd({
        ...starting,
        challengerHp: 200,
        opponentHp: 180,
        challengerUsed: 1,
        opponentUsed: 1,
      }),
    ).toEqual({ over: false, winner: null });
  });
});

describe('tacticalRewards', () => {
  it('pays the bot-duel purses with a loser-rarity bounty', () => {
    const won = tacticalRewards('challenger', ['COMMON'], ['LEGENDARY']);
    expect(won.challengerCoins).toBeGreaterThan(40);
    expect(won.opponentCoins).toBe(10);
    const drawn = tacticalRewards('draw', ['COMMON'], ['COMMON']);
    expect(drawn).toEqual({ challengerCoins: 20, opponentCoins: 20 });
  });
});

describe('group scoring', () => {
  it('weights points by card rarity', () => {
    expect(battleRoundPoints(3, 'COMMON')).toBe(30);
    expect(battleRoundPoints(3, 'LEGENDARY')).toBe(180);
    expect(battleRoundPoints(0, 'LEGENDARY')).toBe(0);
    expect(BATTLE_RARITY_WEIGHT.LEGENDARY).toBe(6);
    expect(rarityWeight('PC')).toBe(2);
  });

  it('scales placement payouts 150/100/50/10', () => {
    expect(placementPayout(1)).toBe(150);
    expect(placementPayout(2)).toBe(100);
    expect(placementPayout(3)).toBe(50);
    expect(placementPayout(4)).toBe(10);
    expect(placementPayout(15)).toBe(10);
    expect(placementPayout(0)).toBe(10);
  });
});

describe('room codes', () => {
  it('mints WK-XXXX codes from the unambiguous alphabet', () => {
    for (let i = 0; i < 25; i += 1) {
      expect(makeRoomCode(Math.random)).toMatch(/^WK-[A-HJ-NP-Z2-9]{4}$/);
    }
    expect(ROOM_MAX_PLAYERS).toBe(15);
  });

  it('normalises player-typed codes and rejects garbage', () => {
    expect(normaliseRoomCode('wk-89a2')).toBe('WK-89A2');
    expect(normaliseRoomCode('WK 89A2')).toBe('WK-89A2');
    expect(normaliseRoomCode('89a2')).toBeNull();
    expect(normaliseRoomCode('WK-XYZ')).toBeNull();
    expect(normaliseRoomCode(null)).toBeNull();
  });
});

describe('generateBattleQuiz wrong options', () => {
  const card = {
    ...CARD,
    displayTitle: 'Great Barrier Reef',
    snippet:
      'The world largest coral system, made of thousands of reefs and islands near Australia.',
    categories: ['Coral reefs', 'World Heritage Sites in Australia'],
  };
  const quiz = generateBattleQuiz(card, 5, () => 0.3);
  const find = (id: string) => quiz.find((question) => question.id === id);
  const wrong = (id: string) =>
    (find(id)?.options ?? []).filter((_, index) => index !== find(id)?.answerIndex);

  it('never offers a second title word as a wrong option', () => {
    const titleWords = card.displayTitle.toLowerCase().split(' ');
    for (const option of wrong('title-word')) {
      expect(titleWords).not.toContain(option.toLowerCase());
    }
  });

  it('never offers a summary word as a wrong option', () => {
    const summary = card.snippet.toLowerCase().split(/[^a-z]+/);
    for (const option of wrong('snippet-word')) {
      expect(summary).not.toContain(option.toLowerCase());
    }
  });

  it('never offers another of the card categories as a wrong option', () => {
    for (const option of wrong('article-category')) {
      expect(card.categories).not.toContain(option);
    }
  });
});
