import type { RarityTier } from '../scoring';
import { isMaintenanceCategory } from '../categories/popular';

/** Per-card shiny odds: one in three thousand pulls. */
export const SHINY_ODDS_ONE_IN = 3_000;

/** Existing rarity border decoration, separate from printing variants. */
export const HOLO_BORDER_TIERS: ReadonlyArray<RarityTier> = [
  'SUPER_RARE',
  'ULTRA_RARE',
  'LEGENDARY',
] as const;

export interface CardVariant {
  /** Retired flag retained for old payloads and stored copies. Always false on new rewards. */
  isFullArt: boolean;
  isShiny: boolean;
}

/** No treatment: the standard printing. */
export const STANDARD_VARIANT: CardVariant = { isFullArt: false, isShiny: false };

/** Older pack history and saved copies may still contain the retired flag. */
export function normalizeCardVariant(variant?: CardVariant | null): CardVariant {
  return { isFullArt: false, isShiny: variant?.isShiny ?? false };
}

export function hasHolographicBorder(rarity: RarityTier, variant: CardVariant): boolean {
  if (variant.isShiny) return true;
  return (HOLO_BORDER_TIERS as readonly RarityTier[]).includes(rarity);
}

/** One shiny draw per card. Full Art is retired; no replacement holo roll yet. */
export function rollCardVariant(_tier: RarityTier, random: () => number): CardVariant {
  return { isFullArt: false, isShiny: random() < 1 / SHINY_ODDS_ONE_IN };
}

/** True when the current shiny treatment applies. */
export function hasVariant(variant: CardVariant): boolean {
  return variant.isShiny;
}

/**
 * Shared category tag across every input list, or null.
 *
 * Normalises (trim + lowercase) before intersecting, but returns the
 * display form from the first list that carries it. Empty intersections -
 * including any empty input - yield null, which sends the crafter to the
 * global pool. Maintenance categories ("Articles with short description",
 * "Living people") never count: nearly every article carries one, so it
 * would steer nothing and read as "from the Articles with short description
 * collection".
 */
export function sharedCollectionTag(categories: ReadonlyArray<readonly string[]>): string | null {
  if (categories.length === 0) return null;
  const first = categories[0] as readonly string[];
  if (first.length === 0) return null;
  const normalise = (tag: string): string => tag.trim().toLowerCase();
  const rest = categories.slice(1).map((list) => new Set(list.map(normalise)));
  for (const tag of first) {
    const key = normalise(tag);
    if (key === '' || isMaintenanceCategory(key)) continue;
    if (rest.every((set) => set.has(key))) return tag.trim();
  }
  return null;
}
