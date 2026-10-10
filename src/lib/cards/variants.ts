/**
 * lib/cards/variants.ts
 * ---------------------------------------------------------------------------
 * Full-art and shiny card variants, per the WikiDecks exclusive-features
 * spec.
 *
 * Variants are aesthetic modifiers rolled per pull, stored per copy
 * (`UserCard.isFullArt` / `isShiny`) - never on the shared `Card` row, so
 * two players opening the same article roll independently.
 *
 * ## Full art (SR and higher)
 *
 * Eligibility: the *delivered* tier is SUPER_RARE, ULTRA_RARE or LEGENDARY.
 * (LEGENDARY_PLUS would qualify by rank but generation never delivers it.)
 * Chance: `FULL_ART_CHANCE` (5%) per eligible card, rolled after the tier
 * resolves - a downgraded pull qualifies on what it actually delivered.
 *
 * ## Shiny (any tier)
 *
 * Independent 1-in-3,000 roll per card (`SHINY_ODDS_ONE_IN`): a Legendary
 * that is already rare still has exactly a 1/3000 chance of also being
 * shiny. The two rolls are independent - a card can be both full-art
 * and shiny.
 *
 * ## `collectionTags`
 *
 * The spec's `collectionTags: String[]` is `Card.categories` in this schema:
 * no new column was added, and every "same collection" rule below reads the
 * category list. Theme matching normalises case and trims.
 */

import type { RarityTier } from '../scoring';

/** Per-card shiny odds: one in three thousand pulls. */
export const SHINY_ODDS_ONE_IN = 3_000;

/** Full-art chance per eligible (SR+) card, as a fraction. */
export const FULL_ART_CHANCE = 0.05;

/** Tiers whose pulls may roll full art. */
export const FULL_ART_ELIGIBLE: ReadonlyArray<RarityTier> = [
  'SUPER_RARE',
  'ULTRA_RARE',
  'LEGENDARY',
  'LEGENDARY_PLUS',
] as const;

/**
 * Tiers rendering the holographic border on rarity alone (no treatment
 * needed). Same ladder as full-art eligibility: SR and above.
 */
export const HOLO_BORDER_TIERS: ReadonlyArray<RarityTier> = [
  'SUPER_RARE',
  'ULTRA_RARE',
  'LEGENDARY',
  'LEGENDARY_PLUS',
] as const;

export interface CardVariant {
  isFullArt: boolean;
  isShiny: boolean;
}

/** No treatment: the standard printing. */
export const STANDARD_VARIANT: CardVariant = { isFullArt: false, isShiny: false };

/** True when the delivered tier may roll full art. */
export function isFullArtEligible(tier: RarityTier): boolean {
  return (FULL_ART_ELIGIBLE as readonly RarityTier[]).includes(tier);
}

/**
 * Holographic border eligibility: full art, shiny, or base rarity SR+.
 *
 * Treatments trigger it at *any* tier (a shiny Common still holos);
 * otherwise the ladder decides. Non-eligible cards (C/PC/R, standard
 * printing) omit the wrapper entirely.
 */
export function hasHolographicBorder(rarity: RarityTier, variant: CardVariant): boolean {
  if (variant.isFullArt || variant.isShiny) return true;
  return (HOLO_BORDER_TIERS as readonly RarityTier[]).includes(rarity);
}

/**
 * Roll both variant flags for one delivered card.
 *
 * Two independent draws from the same `random` stream: first the full-art
 * gate (only when eligible), then the global shiny gate. Deterministic per
 * stream, so seeded pack generation reproduces variants exactly.
 */
export function rollCardVariant(tier: RarityTier, random: () => number): CardVariant {
  const isFullArt = isFullArtEligible(tier) && random() < FULL_ART_CHANCE;
  const isShiny = random() < 1 / SHINY_ODDS_ONE_IN;
  return { isFullArt, isShiny };
}

/** True when either treatment applies. */
export function hasVariant(variant: CardVariant): boolean {
  return variant.isFullArt || variant.isShiny;
}

/**
 * Shared category tag across every input list, or null.
 *
 * Normalises (trim + lowercase) before intersecting, but returns the
 * display form from the first list that carries it. Empty intersections -
 * including any empty input - yield null, which sends the crafter to the
 * global pool.
 */
export function sharedCollectionTag(categories: ReadonlyArray<readonly string[]>): string | null {
  if (categories.length === 0) return null;
  const first = categories[0] as readonly string[];
  if (first.length === 0) return null;
  const normalise = (tag: string): string => tag.trim().toLowerCase();
  const rest = categories.slice(1).map((list) => new Set(list.map(normalise)));
  for (const tag of first) {
    const key = normalise(tag);
    if (key === '') continue;
    if (rest.every((set) => set.has(key))) return tag.trim();
  }
  return null;
}
