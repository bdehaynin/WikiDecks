/**
 * lib/collections.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for set completion and reward math.
 *
 * The claim route enforces these numbers transactionally; these tests pin
 * the shared understanding of what a finished set pays.
 */

import { describe, expect, it } from 'vitest';

import { rarestInSet, setProgress, setReward } from './collections';

describe('setReward', () => {
  it('multiplies set size by 100 and the rarest-tier multiplier', () => {
    // 10 Commons: 10 × 100 × 1.
    expect(setReward(10, 'COMMON')).toBe(1000);
    // 10-card Legendary shelf: 10 × 100 × 5.
    expect(setReward(10, 'LEGENDARY')).toBe(5000);
    // Fractional multipliers round to whole wikicoins.
    expect(setReward(3, 'PC')).toBe(375);
    // A single Legendary card still clears the floor: 1 x 100 x 5.
    expect(setReward(1, 'LEGENDARY')).toBe(500);
  });

  it('floors degenerate sets honestly', () => {
    expect(setReward(0, 'LEGENDARY')).toBe(0);
    expect(setReward(-4, 'COMMON')).toBe(0);
    expect(setReward(1, 'COMMON')).toBe(100);
  });
});

describe('rarestInSet', () => {
  it('picks the rarest tier, COMMON when empty', () => {
    expect(rarestInSet(['COMMON', 'RARE', 'PC'])).toBe('RARE');
    expect(rarestInSet([])).toBe('COMMON');
    expect(rarestInSet(['LEGENDARY', 'ULTRA_RARE'])).toBe('LEGENDARY');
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
