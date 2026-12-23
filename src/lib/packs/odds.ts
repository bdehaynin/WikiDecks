import { isRarityAtLeast, type RarityTier } from '@/lib/scoring';

import { packOddsForTier, STANDARD_BOOSTER_DEFINITION } from './index';

/** "Found in 1 of 46 packs", for tiers rare enough to brag about; null below Super Rare. */
export function rarityOddsLine(rarity: RarityTier): string | null {
  if (!isRarityAtLeast(rarity, 'SUPER_RARE')) return null;
  const packs = Math.round(100 / packOddsForTier(STANDARD_BOOSTER_DEFINITION, rarity));
  return `Found in 1 of ${packs} packs`;
}
