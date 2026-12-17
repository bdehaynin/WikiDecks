import { describe, expect, it } from 'vitest';
import {
  CHEST_GOALS,
  canOpenChest,
  chestCoins,
  chestGoalFor,
  chestTarget,
  chestThresholds,
  reachedTiers,
} from './guild-chest';

const MONDAY = Date.UTC(2026, 11, 14, 12);
const WEEK = 7 * 86_400_000;

describe('guild chest rules', () => {
  it('keeps one goal for the whole week and rotates through every goal', () => {
    expect(chestGoalFor(MONDAY)).toBe(chestGoalFor(MONDAY + 5 * 86_400_000));
    const kinds = new Set([0, 1, 2].map((i) => chestGoalFor(MONDAY + i * WEEK).kind));
    expect(kinds.size).toBe(CHEST_GOALS.length);
    expect(chestGoalFor(MONDAY + 3 * WEEK)).toBe(chestGoalFor(MONDAY));
  });

  it('scales with the roster but treats small guilds as three members', () => {
    const battles = CHEST_GOALS.find((g) => g.kind === 'battles')!;
    expect(chestTarget(battles, 1)).toBe(9);
    expect(chestTarget(battles, 10)).toBe(30);
  });

  it('puts the gold chest at the full target', () => {
    expect(chestThresholds(9).map((t) => t.needed)).toEqual([3, 6, 9]);
    expect(chestThresholds(10).map((t) => t.needed)).toEqual([4, 7, 10]);
    expect(reachedTiers(6, 9)).toEqual([1, 2]);
    expect(reachedTiers(0, 9)).toEqual([]);
  });

  it('opens a reached chest once, and only for members who helped', () => {
    const base = { progress: 6, target: 9, contribution: 1, alreadyOpened: [] as number[] };
    expect(canOpenChest({ ...base, tier: 2 })).toBe('ok');
    expect(canOpenChest({ ...base, tier: 3 })).toBe('not_reached');
    expect(canOpenChest({ ...base, tier: 1, contribution: 0 })).toBe('no_contribution');
    expect(canOpenChest({ ...base, tier: 1, alreadyOpened: [1] })).toBe('already_opened');
    expect(canOpenChest({ ...base, tier: 7 })).toBe('unknown_tier');
    expect(chestCoins(3)).toBe(100);
  });
});
