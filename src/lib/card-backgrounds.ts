/**
 * lib/card-backgrounds.ts
 * ---------------------------------------------------------------------------
 * Rarity-mapped card background assets.
 *
 * The seven validated PNGs live in `public/card-backgrounds/` (moved from
 * the root `card_backgrounds/` drop folder so Next serves them at stable
 * `/card-backgrounds/*.png` URLs). `WikiCard` paints the text-and-stats
 * section over the tier's asset - never the artwork zone - with a
 * translucent dark overlay plus text shadows, so white glyphs hold WCAG AA
 * contrast on every background.
 *
 * Filenames are the contract with the art pipeline: renaming a PNG means
 * updating this table, not the renderer.
 */

import type { RarityTier } from './scoring';

/** Public URL per tier, keyed by the Prisma enum name. */
export const CARD_BACKGROUNDS: Record<RarityTier, string> = {
  COMMON: '/card-backgrounds/common.png',
  PC: '/card-backgrounds/uncommon.png',
  RARE: '/card-backgrounds/rare.png',
  SUPER_RARE: '/card-backgrounds/super_rare.png',
  ULTRA_RARE: '/card-backgrounds/ultra_rare.png',
  LEGENDARY: '/card-backgrounds/legendary.png',
  LEGENDARY_PLUS: '/card-backgrounds/legendary_plus.png',
} as const;

/** Background URL for a tier (falls back to Common for unknown input). */
export function cardBackgroundUrl(rarity: RarityTier): string {
  return CARD_BACKGROUNDS[rarity] ?? CARD_BACKGROUNDS.COMMON;
}
