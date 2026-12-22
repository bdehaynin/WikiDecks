/**
 * lib/card-backgrounds.ts
 * ---------------------------------------------------------------------------
 * Rarity-mapped card background assets.
 *
 * The six textures live in `public/card-backgrounds/` as WebP: the original
 * PNGs (`design/card-backgrounds/`) weighed 10.7 MB together and were the bulk
 * of every first visit, against 0.6 MB now at the same size and look. Names
 * carry a content hash and are cached for good (see `next.config.mjs`), so a
 * changed texture needs a new name. `WikiCard` paints the whole card body over
 * the tier's texture.
 */

import type { RarityTier } from './scoring';

/** Public URL per tier, keyed by the Prisma enum name. */
export const CARD_BACKGROUNDS: Record<RarityTier, string> = {
  COMMON: '/card-backgrounds/common.826ca034.webp',
  PC: '/card-backgrounds/uncommon.7f18af13.webp',
  RARE: '/card-backgrounds/rare.ec9b32ea.webp',
  SUPER_RARE: '/card-backgrounds/super_rare.55f83bbf.webp',
  ULTRA_RARE: '/card-backgrounds/ultra_rare.223bdf39.webp',
  LEGENDARY: '/card-backgrounds/legendary.6e892e95.webp',
} as const;

/** Background URL for a tier (falls back to Common for unknown input). */
export function cardBackgroundUrl(rarity: RarityTier): string {
  return CARD_BACKGROUNDS[rarity] ?? CARD_BACKGROUNDS.COMMON;
}
