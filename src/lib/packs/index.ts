/**
 * lib/packs/index.ts
 * ---------------------------------------------------------------------------
 * Pure booster-pack definitions and weighted randomness.
 *
 * No I/O here - see `lib/server/pool.ts` for the network side and
 * `lib/card-pool.ts` for the article pool.
 *
 * ## Why packs are generated from a seed
 *
 * `openPack` derives every draw from a single integer seed. The server mints
 * the seed, reveals nothing but the seed to the client, and the client runs
 * the identical deterministic draws. Two consequences:
 *
 *   1. The pack cannot be re-rolled by reloading the page (the obvious
 *      exploit against any "reveal my cards" endpoint).
 *   2. Reveals animate without a round-trip, so the opening feels instant.
 *
 * The server must therefore always treat a client-supplied seed as untrusted
 * input and re-validate the resulting cards against its own record.
 */

import type { CardSource, DisplayCard } from '../card-types';
import { RARITY_TIERS, rarityRank, type RarityTier } from '../scoring';
import type { CardVariant } from '../cards/variants';
import type { PackArt } from './pack-art';

/**
 * A fully-opened booster pack.
 *
 * Declared here, in a pure module, because it crosses the server/client
 * boundary: the server computes it and the client animates the reveal.
 */
export interface PackOpening {
  pack: PackDefinition;
  /** The seed these cards were derived from; store this to prove the result. */
  seed: string;
  cards: DisplayCard[];
  /** Rarity actually delivered per slot, in reveal order. */
  deliveredRarities: RarityTier[];
  /** Rarities the pack rolled but could not honour. */
  requestedRarities: RarityTier[];
  /** Variant treatment per slot, index-aligned with `cards`. */
  variants: CardVariant[];
  /** True when any slot came out below its rolled rarity. */
  downgraded: boolean;
  source: CardSource;
  notice: string | null;
}

export interface PackDefinition {
  id: string;
  name: string;
  description: string;
  /** Cards revealed per pack. */
  cardCount: number;
  /** Coin cost to buy. */
  cost: number;
  /**
   * Per-card odds. Values are relative weights and are normalised at draw
   * time, so they do not have to sum to a round number - just edit the ratios
   * and go.
   */
  weights: Record<RarityTier, number>;
  /** Tailwind classes for the pack's accent colour. */
  accent: string;
  /** Art of the sealed 3D pack, when the pack has its own (`lib/packs/pack-art.ts`). */
  art?: PackArt;
}

export const PACKS: readonly PackDefinition[] = [
  {
    id: 'starter-folio',
    name: 'Starter Folio',
    description: 'A budget-friendly way to grow your collection.',
    cardCount: 5,
    cost: 250,
    weights: {
      COMMON: 7000,
      PC: 2000,
      RARE: 800,
      SUPER_RARE: 180,
      ULTRA_RARE: 18,
      LEGENDARY: 2,
    },
    accent: 'from-slate-500/20 to-slate-800/5 border-slate-500/40',
  },
  {
    id: 'frontier-pack',
    name: 'Frontier Pack',
    description: 'A pack with increased odds of higher rarities.',
    cardCount: 5,
    cost: 750,
    weights: {
      COMMON: 4000,
      PC: 3000,
      RARE: 2000,
      SUPER_RARE: 800,
      ULTRA_RARE: 190,
      LEGENDARY: 11,
    },
    accent: 'from-blue-500/20 to-blue-800/5 border-blue-500/40',
  },
  {
    id: 'encyclopedic-vault',
    name: 'Encyclopedic Vault',
    description: 'Seven cards with increased odds of Super Rare or higher.',
    cardCount: 7,
    cost: 1500,
    weights: {
      COMMON: 2000,
      PC: 2500,
      RARE: 3000,
      SUPER_RARE: 2000,
      ULTRA_RARE: 450,
      LEGENDARY: 55,
    },
    accent: 'from-amber-500/20 to-amber-800/5 border-amber-500/40',
  },
] as const;

export const PACKS_BY_ID: ReadonlyMap<string, PackDefinition> = new Map(
  PACKS.map((pack) => [pack.id, pack]),
);

export function getPack(packId: string): PackDefinition {
  const pack = PACKS_BY_ID.get(packId);
  if (!pack) {
    throw new Error(`Unknown pack "${packId}". Known packs: ${[...PACKS_BY_ID.keys()].join(', ')}`);
  }
  return pack;
}

// ---------------------------------------------------------------------------
// Official drop rates & the free booster
// ---------------------------------------------------------------------------

/**
 * Per-card drop rates matching the WikiMasters figures documented in
 * docs/wiki-masters-packs.md §8. Paid boosters keep their own differentiated
 * tables; the Standard Booster uses these rates as its base rarity rolls.
 *
 *   C 71.799 / PC 18.78 / R 6.51 / SR 2.41 / UR 0.44 / L 0.061 (= 100)
 */
export const OFFICIAL_DROP_WEIGHTS: Record<RarityTier, number> = {
  COMMON: 71.799,
  PC: 18.78,
  RARE: 6.51,
  SUPER_RARE: 2.41,
  ULTRA_RARE: 0.44,
  LEGENDARY: 0.061,
};

/** Cards minted per standard booster opening. */
export const STANDARD_BOOSTER_CARD_COUNT = 5;

/** Floor of the guarantee: every booster holds at least this tier or better. */
export const STANDARD_BOOSTER_GUARANTEED_MINIMUM: RarityTier = 'PC';

/**
 * The standard-booster definition. Deliberately *not* a member of `PACKS`: it
 * costs nothing and is never sold, so the store UI (which lists `PACKS`)
 * cannot offer it and the purchase route (which looks packs up in
 * `PACKS_BY_ID`) cannot charge for it.
 *
 * The persisted id stays `free-booster` (history rows reference it); only
 * the display name moved to Standard Booster.
 */
export const STANDARD_BOOSTER_DEFINITION: PackDefinition = {
  id: 'free-booster',
  name: 'Standard Booster',
  description: 'Five cards, including at least one Uncommon or higher.',
  cardCount: STANDARD_BOOSTER_CARD_COUNT,
  cost: 0,
  weights: OFFICIAL_DROP_WEIGHTS,
  accent: 'from-emerald-500/20 to-emerald-800/5 border-emerald-500/40',
};

/**
 * Roll a booster line-up on the official weights.
 *
 * Drawn as a single pass so the distribution is reproducible from the seed.
 */
export function rollBoosterRarities(count: number, random: () => number): RarityTier[] {
  return Array.from({ length: Math.max(0, Math.floor(count)) }, () =>
    drawRarity(OFFICIAL_DROP_WEIGHTS, random),
  );
}

/**
 * Enforce the guaranteed minimum: if no slot rolled `minimum` or better, a
 * uniformly-chosen slot is upgraded to exactly `minimum`.
 *
 * This guarantee only changes a five-Common lineup, replacing one Common
 * with an Uncommon. Rates shown in the odds table are the base per-card rolls;
 * the guarantee slightly shifts Common and Uncommon frequencies in practice.
 */
export function ensureMinimumRarity(
  rolled: readonly RarityTier[],
  minimum: RarityTier,
  random: () => number,
): RarityTier[] {
  if (rolled.length === 0) return [];
  const floor = rarityRank(minimum);
  if (rolled.some((tier) => rarityRank(tier) >= floor)) return [...rolled];
  const lucky = Math.min(Math.floor(random() * rolled.length), rolled.length - 1);
  return rolled.map((tier, index) => (index === lucky ? minimum : tier));
}

/** Total weight across all tiers; used to normalise the draw. */
export function totalWeight(weights: Record<RarityTier, number>): number {
  return RARITY_TIERS.reduce((sum, tier) => sum + Math.max(0, weights[tier]), 0);
}

// ---------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------

/**
 * FNV-1a. Turns a seed string into a 32-bit integer.
 *
 * Chosen over a "random" seed because it is stable across runs and platforms:
 * the same `seed-1234` always opens the same pack, on every machine.
 */
export function hashSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * mulberry32 - a compact, well-distributed 32-bit PRNG.
 *
 * Returns a function producing floats in [0, 1). Sufficient for pack odds and
 * deliberately *not* suitable for anything security-sensitive.
 */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Draw one rarity using weighted probabilities.
 *
 * Tiers with a zero or negative weight are skipped, so a pack definition can
 * opt out of Legendary simply by setting it to `0`.
 */
export function drawRarity(weights: Record<RarityTier, number>, random: () => number): RarityTier {
  const total = totalWeight(weights);
  if (total <= 0) {
    throw new Error('Pack weights sum to zero; at least one tier must be possible.');
  }

  // random() is in [0, 1); guard against a float that rounds up to 1.
  let roll = Math.min(random(), 1 - Number.EPSILON) * total;

  for (const tier of RARITY_TIERS) {
    const weight = Math.max(0, weights[tier]);
    if (weight <= 0) continue;
    if (roll < weight) return tier;
    roll -= weight;
  }

  // Unreachable in exact arithmetic; a floating-point fall-through lands on the
  // last tier that had any weight at all.
  for (let i = RARITY_TIERS.length - 1; i >= 0; i -= 1) {
    const tier = RARITY_TIERS[i] as RarityTier;
    if (Math.max(0, weights[tier]) > 0) return tier;
  }
  return 'COMMON';
}

/**
 * Actual per-card probability for a tier, normalised to a percentage.
 * Surfaced in the UI so players can see real odds rather than marketing ones.
 */
export function tierProbability(pack: PackDefinition, tier: RarityTier): number {
  const total = totalWeight(pack.weights);
  if (total <= 0) return 0;
  return (Math.max(0, pack.weights[tier]) / total) * 100;
}

/**
 * Probability that a pack of this size contains *at least one* of a tier.
 * Computed as `1 - P(none)` under independence, which is how pack odds are
 * conventionally quoted.
 */
export function packOddsForTier(pack: PackDefinition, tier: RarityTier): number {
  const noneChance = (1 - tierProbability(pack, tier) / 100) ** pack.cardCount;
  return (1 - noneChance) * 100;
}

/**
 * Roll the full rarity line-up for a pack.
 *
 * Drawn as a single pass so the *distribution* of results is reproducible
 * from the seed and identical on client and server.
 */
export function rollPackRarities(pack: PackDefinition, random: () => number): RarityTier[] {
  return Array.from({ length: pack.cardCount }, () => drawRarity(pack.weights, random));
}

/** Best (rarest) tier in a set of pulls. */
export function highestRarity(rarities: readonly RarityTier[]): RarityTier {
  let best: RarityTier = 'COMMON';
  for (const rarity of rarities) {
    if (RARITY_TIERS.indexOf(rarity) > RARITY_TIERS.indexOf(best)) best = rarity;
  }
  return best;
}
