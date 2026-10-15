import { describe, expect, it } from 'vitest';
import {
  calibrateLegendaryPopulation,
  calibrateRarityTiers,
  LEGENDARY_POPULATION_POLICY,
} from './rarity-calibration';

const snapshot = {
  complete: true,
  windowDays: 30,
  eligibleArticles: 1_000_000,
  buckets: [
    { views: 500_000, articles: 100 },
    { views: 250_000, articles: 200 },
    { views: 100_000, articles: 400 },
    { views: 50_000, articles: 4000 },
    { views: 0, articles: 995_300 },
  ],
};

describe('Legendary population calibration', () => {
  it('calibrates all tiers together and accounts for every article exactly once', () => {
    const policy = calibrateRarityTiers({
      complete: true,
      windowDays: 30,
      eligibleArticles: 1_000_000,
      buckets: [
        { views: 100_000, articles: 600 },
        { views: 20_000, articles: 4300 },
        { views: 5000, articles: 24000 },
        { views: 1000, articles: 65000 },
        { views: 200, articles: 188000 },
        { views: 0, articles: 718100 },
      ],
    });
    expect(policy.thresholds.map((row) => row.minPageviews)).toEqual([
      100_000, 20_000, 5000, 1000, 200, 0,
    ]);
    expect(policy.counts).toEqual({
      LEGENDARY: 600,
      ULTRA_RARE: 4300,
      SUPER_RARE: 24000,
      RARE: 65000,
      PC: 188000,
      COMMON: 718100,
    });
    expect(Object.values(policy.counts).reduce((sum, count) => sum + count, 0)).toBe(1_000_000);
    expect(() => calibrateRarityTiers(snapshot)).toThrow(); // Not enough distinct populated bands.
  });
  it('targets about 4,350 articles at the measured English Wikipedia scale', () => {
    expect(Math.round(7_252_840 * LEGENDARY_POPULATION_POLICY.targetShare)).toBe(4352);
  });

  it('derives a floor from actual traffic rather than a fixed guessed cutoff', () => {
    expect(calibrateLegendaryPopulation(snapshot)).toMatchObject({
      targetArticles: 600,
      minimumViews: 100_000,
      articles: 700,
      boundaryArticles: 400,
    });
  });

  it('keeps equal-view titles together and chooses the closer side of the boundary', () => {
    expect(
      calibrateLegendaryPopulation({
        ...snapshot,
        buckets: [
          { views: 200_000, articles: 500 },
          { views: 100_000, articles: 300 },
          { views: 0, articles: 999_200 },
        ],
      }),
    ).toMatchObject({ targetArticles: 600, minimumViews: 200_000, articles: 500 });
  });

  it('merges duplicate buckets and accepts unordered input', () => {
    const original = calibrateLegendaryPopulation(snapshot);
    expect(
      calibrateLegendaryPopulation({
        ...snapshot,
        buckets: [
          ...snapshot.buckets.slice(1),
          { views: 500_000, articles: 40 },
          { views: 500_000, articles: 60 },
        ],
      }),
    ).toEqual(original);
  });

  it('rejects partial, wrong-window, incomplete and corrupt snapshots', () => {
    expect(() => calibrateLegendaryPopulation({ ...snapshot, complete: false })).toThrow(
      'complete',
    );
    expect(() => calibrateLegendaryPopulation({ ...snapshot, windowDays: 31 })).toThrow('30-day');
    expect(() =>
      calibrateLegendaryPopulation({ ...snapshot, buckets: snapshot.buckets.slice(1) }),
    ).toThrow('cover');
    expect(() =>
      calibrateLegendaryPopulation({ ...snapshot, buckets: [{ views: NaN, articles: 1_000_000 }] }),
    ).toThrow('Invalid');
    expect(() =>
      calibrateLegendaryPopulation({ ...snapshot, buckets: [{ views: 100, articles: -1 }] }),
    ).toThrow('Invalid');
  });

  it('does not fill the target with zero-traffic articles', () => {
    expect(
      calibrateLegendaryPopulation({
        ...snapshot,
        buckets: [
          { views: 5, articles: 10 },
          { views: 0, articles: 999_990 },
        ],
      }),
    ).toMatchObject({ targetArticles: 600, minimumViews: 5, articles: 10 });
    expect(() =>
      calibrateLegendaryPopulation({
        ...snapshot,
        buckets: [{ views: 0, articles: 1_000_000 }],
      }),
    ).toThrow('positive traffic');
  });
});
