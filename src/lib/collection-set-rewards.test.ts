import { describe, expect, it } from 'vitest';

import { COLLECTION_SET_REWARDS } from './collection-set-rewards';

describe('curated collection-set rewards', () => {
  it('provides a rounded coin reward and thematic title for every curated set', () => {
    expect(COLLECTION_SET_REWARDS).toHaveLength(158);
    expect(COLLECTION_SET_REWARDS.every((set) => set.rewardTitle.length > 0)).toBe(true);
    expect(COLLECTION_SET_REWARDS.every((set) => set.rewardCoins % 50 === 0)).toBe(true);
  });

  it('keeps rewards within the approved tier ranges', () => {
    for (const set of COLLECTION_SET_REWARDS) {
      const [min, max] =
        set.tier === 'Medium' ? [50, 150] : set.tier === 'Large' ? [200, 350] : [400, 600];
      expect(set.rewardCoins).toBeGreaterThanOrEqual(min);
      expect(set.rewardCoins).toBeLessThanOrEqual(max);
    }
  });
});
