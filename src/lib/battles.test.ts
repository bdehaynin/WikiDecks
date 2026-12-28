/**
 * lib/battles.test.ts
 * ---------------------------------------------------------------------------
 * Question counts per rarity, turn damage and who wins a finished battle.
 */

import { describe, expect, it } from 'vitest';

import { evaluateTacticalEnd, tacticalDamage, tacticalQuestionsForRarity } from './battles';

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

describe('tacticalDamage', () => {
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
