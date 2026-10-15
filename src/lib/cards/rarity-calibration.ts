import { rarityForPageviews, validateRarityThresholds, type RarityThreshold } from './rarity';
import type { RarityTier } from '../scoring';

/** Population goal for a complete, eligible English Wikipedia source index. */
export const LEGENDARY_POPULATION_POLICY = {
  version: 'english-population-v1',
  // Approximately 1,700 / 2.78M in the supplied WikiMasters reference.
  targetShare: 0.0006,
  windowDays: 30,
} as const;

export interface RarityPopulationSnapshot {
  complete: boolean;
  windowDays: number;
  eligibleArticles: number;
  /** Histogram must include eligible zero-traffic articles and exclude unknown metrics. */
  buckets: readonly { views: number; articles: number }[];
}

/** Cumulative shares at or above each tier, based on the supplied reference catalogue. */
export const RARITY_POPULATION_TARGETS: ReadonlyArray<{ rarity: RarityTier; share: number }> = [
  { rarity: 'LEGENDARY', share: 0.0006 },
  { rarity: 'ULTRA_RARE', share: 0.0049 },
  { rarity: 'SUPER_RARE', share: 0.0289 },
  { rarity: 'RARE', share: 0.0939 },
  { rarity: 'PC', share: 0.2819 },
];

/** Calibrate all six bands together; rounded floors are re-counted, never treated as exact quotas. */
export function calibrateRarityTiers(snapshot: RarityPopulationSnapshot) {
  calibrateLegendaryPopulation(snapshot); // Validate complete coverage and numeric inputs.
  const merged = new Map<number, number>();
  for (const bucket of snapshot.buckets)
    merged.set(bucket.views, (merged.get(bucket.views) ?? 0) + bucket.articles);
  const buckets = [...merged].filter(([views]) => views > 0).sort((a, b) => b[0] - a[0]);
  const thresholds: RarityThreshold[] = RARITY_POPULATION_TARGETS.map(({ rarity, share }) => {
    const target = Math.max(1, Math.round(snapshot.eligibleArticles * share));
    let count = 0;
    let previousViews: number | null = null;
    let selected = buckets.at(-1)![0];
    for (const [views, articles] of buckets) {
      if (count + articles >= target) {
        selected =
          previousViews !== null && target - count <= count + articles - target
            ? previousViews
            : views;
        break;
      }
      count += articles;
      previousViews = views;
    }
    const precision = 10 ** Math.max(0, Math.floor(Math.log10(selected)) - 1);
    return { rarity, minPageviews: Math.max(1, Math.round(selected / precision) * precision) };
  });
  thresholds.push({ rarity: 'COMMON', minPageviews: 0 });
  validateRarityThresholds(thresholds);
  const counts = Object.fromEntries(thresholds.map(({ rarity }) => [rarity, 0])) as Record<
    RarityTier,
    number
  >;
  for (const bucket of snapshot.buckets)
    counts[rarityForPageviews(bucket.views, thresholds).rarity] += bucket.articles;
  if (Object.values(counts).some((count) => count === 0))
    throw new Error('Snapshot cannot support six nonempty rarity pools.');
  return {
    version: LEGENDARY_POPULATION_POLICY.version,
    thresholds,
    counts,
    eligibleArticles: snapshot.eligibleArticles,
    targets: RARITY_POPULATION_TARGETS,
  };
}

/**
 * Choose a pageview floor near the desired population, keeping equal-view
 * articles together. This is an offline calibration proposal, not a dynamic
 * runtime override or permission to reclassify player-owned cards.
 */
export function calibrateLegendaryPopulation(snapshot: RarityPopulationSnapshot) {
  if (!snapshot.complete || snapshot.windowDays !== LEGENDARY_POPULATION_POLICY.windowDays) {
    throw new Error('Legendary calibration requires a complete eligible 30-day snapshot.');
  }
  if (!Number.isSafeInteger(snapshot.eligibleArticles) || snapshot.eligibleArticles <= 0) {
    throw new Error('Invalid eligible article count.');
  }
  const merged = new Map<number, number>();
  let accountedFor = 0;
  for (const bucket of snapshot.buckets) {
    if (
      !Number.isSafeInteger(bucket.views) ||
      bucket.views < 0 ||
      !Number.isSafeInteger(bucket.articles) ||
      bucket.articles <= 0
    ) {
      throw new Error('Invalid pageview histogram bucket.');
    }
    accountedFor += bucket.articles;
    if (!Number.isSafeInteger(accountedFor)) throw new Error('Histogram count overflow.');
    merged.set(bucket.views, (merged.get(bucket.views) ?? 0) + bucket.articles);
  }
  if (accountedFor !== snapshot.eligibleArticles) {
    throw new Error('Histogram does not cover every eligible article.');
  }
  const buckets = [...merged.entries()].filter(([views]) => views > 0).sort((a, b) => b[0] - a[0]);
  if (buckets.length === 0) throw new Error('No measured positive traffic for calibration.');
  const targetArticles = Math.max(
    1,
    Math.round(snapshot.eligibleArticles * LEGENDARY_POPULATION_POLICY.targetShare),
  );
  let count = 0;
  let previous: { minimumViews: number; articles: number; boundaryArticles: number } | null = null;
  for (const [views, articles] of buckets) {
    const next = { minimumViews: views, articles: count + articles, boundaryArticles: articles };
    if (next.articles >= targetArticles) {
      const proposal =
        previous && targetArticles - count <= next.articles - targetArticles ? previous : next;
      return { policyVersion: LEGENDARY_POPULATION_POLICY.version, targetArticles, ...proposal };
    }
    count = next.articles;
    previous = next;
  }
  // A complete low-traffic snapshot may have fewer positive-view articles than
  // the target. Do not promote unviewed articles simply to fill a quota.
  return { policyVersion: LEGENDARY_POPULATION_POLICY.version, targetArticles, ...previous! };
}
