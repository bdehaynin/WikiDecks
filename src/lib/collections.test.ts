/**
 * lib/collections.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for set completion and reward math.
 *
 * The claim route enforces these numbers transactionally; these tests pin
 * the shared understanding of what a finished set pays.
 */

import { describe, expect, it } from 'vitest';

import { collectableTotal, rarestInSet, setProgress, setReward } from './collections';

describe('setReward', () => {
  it('scales rewards with set size and applies a modest rarity premium', () => {
    // 10 Commons: 10 × 15 × 1.
    expect(setReward(10, 'COMMON')).toBe(150);
    // 10-card Legendary shelf: 10 × 15 × 2.
    expect(setReward(10, 'LEGENDARY')).toBe(300);
    // Fractional multipliers round to whole wikicoins.
    expect(setReward(3, 'PC')).toBe(50);
    // A single Legendary card still clears the 50-coin floor.
    expect(setReward(1, 'LEGENDARY')).toBe(50);
  });

  it('floors degenerate sets honestly', () => {
    expect(setReward(0, 'LEGENDARY')).toBe(0);
    expect(setReward(-4, 'COMMON')).toBe(0);
    expect(setReward(1, 'COMMON')).toBe(50);
  });
});

describe('rarestInSet', () => {
  it('picks the rarest tier, COMMON when empty', () => {
    expect(rarestInSet(['COMMON', 'RARE', 'PC'])).toBe('RARE');
    expect(rarestInSet([])).toBe('COMMON');
    expect(rarestInSet(['LEGENDARY', 'ULTRA_RARE'])).toBe('LEGENDARY');
  });
});

describe('collectableTotal', () => {
  it('writes off a sliver of articles that never got a card', () => {
    expect(collectableTotal(260, 259)).toBe(259);
    expect(collectableTotal(54, 52)).toBe(52);
    expect(collectableTotal(25, 25)).toBe(25);
  });

  it('counts a set that is still being imported in full', () => {
    expect(collectableTotal(25, 20)).toBe(25);
    expect(collectableTotal(700, 0)).toBe(700);
  });
});

describe('setProgress', () => {
  it('reports owned/total, floored percent and completion', () => {
    expect(setProgress('Physics', 7, 10)).toEqual({
      category: 'Physics',
      owned: 7,
      total: 10,
      percent: 70,
      complete: false,
    });
    expect(setProgress('Physics', 10, 10).complete).toBe(true);
    expect(setProgress('Physics', 3, 7).percent).toBe(42);
  });

  it('clamps over-counts and empties without crashing', () => {
    expect(setProgress('Physics', 12, 10)).toEqual({
      category: 'Physics',
      owned: 10,
      total: 10,
      percent: 100,
      complete: true,
    });
    expect(setProgress('Physics', 0, 0)).toEqual({
      category: 'Physics',
      owned: 0,
      total: 0,
      percent: 0,
      complete: false,
    });
  });
});
