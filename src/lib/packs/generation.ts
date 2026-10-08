/**
 * lib/packs/generation.ts
 * ---------------------------------------------------------------------------
 * Booster-pack generation, per the WikiMasters spec.
 *
 * Every opened pack yields `PACK_CARD_COUNT` (5) cards, sorted in ascending
 * rarity order (C → L) for the reveal. Generation is three pure steps over a
 * seeded PRNG so client and server reproduce the same opening from the seed:
 *
 *   1. roll each slot on the pack's weights,
 *   2. enforce the guaranteed minimum (upgrade-only, never downgrade),
 *   3. stable-sort the line-up ascending by tier.
 *
 * Steps 1–2 live in `lib/packs/index.ts` (shared with the odds UI); this
 * module owns step 3 and the composition. Regeneration timing (1 pack per 10
 * minutes, cap 10) lives in `lib/boosters.ts` — the stockpile clock — not
 * here: generation answers "what is in this pack", boosters answers "when
 * may I open one".
 */

import { rarityRank, type RarityTier } from '../scoring';
import { rollCardVariant, type CardVariant } from '../cards/variants';
import {
  createRandom,
  drawRarity,
  ensureMinimumRarity,
  hashSeed,
  OFFICIAL_DROP_WEIGHTS,
} from './index';

/** Cards revealed per opened booster. */
export const PACK_CARD_COUNT = 5;

/**
 * Stable ascending sort by tier (C → L), applied to parallel arrays so card
 * order and rarity order stay aligned.
 *
 * Stability matters: equal-tier cards keep their rolled order, so the sort
 * is a pure function of the roll — same seed, same reveal, on every machine.
 * Returns fresh arrays; inputs are never mutated.
 */
export function sortPackContents<T>(
  cards: readonly T[],
  tiers: readonly RarityTier[],
): { cards: T[]; tiers: RarityTier[] } {
  const order = cards.map((_, index) => index);
  order.sort((a, b) => {
    const left = tiers[a] as RarityTier;
    const right = tiers[b] as RarityTier;
    const byTier = rarityRank(left) - rarityRank(right);
    return byTier !== 0 ? byTier : (a as number) - (b as number);
  });
  return {
    cards: order.map((index) => cards[index] as T),
    tiers: order.map((index) => tiers[index] as RarityTier),
  };
}

/** True when every tier is at or below its predecessor (ascending). */
export function isAscending(tiers: readonly RarityTier[]): boolean {
  return tiers.every((tier, index) =>
    index === 0 ? true : rarityRank(tier) >= rarityRank(tiers[index - 1] as RarityTier),
  );
}

export interface FinalizedLineup<T> {
  cards: T[];
  tiers: RarityTier[];
  variants: CardVariant[];
}

/**
 * Roll variants and sort the reveal ascending.
 *
 * Variants roll in delivery order *before* the sort, straight off the same
 * seeded stream as the rarity draws — so the whole opening (tiers plus
 * treatments) reproduces exactly from the seed. The ascending sort then
 * permutes cards, tiers and variants together; all three arrays stay
 * index-aligned for the caller to persist.
 */
export function finalizePackLineup<T>(
  cards: readonly T[],
  tiers: readonly RarityTier[],
  random: () => number,
): FinalizedLineup<T> {
  const variants = tiers.map((tier) => rollCardVariant(tier, random));
  const order = cards.map((_, index) => index);
  order.sort((a, b) => {
    const byTier = rarityRank(tiers[a] as RarityTier) - rarityRank(tiers[b] as RarityTier);
    return byTier !== 0 ? byTier : a - b;
  });
  return {
    cards: order.map((index) => cards[index] as T),
    tiers: order.map((index) => tiers[index] as RarityTier),
    variants: order.map((index) => variants[index] as CardVariant),
  };
}

export interface GeneratePackInput {
  /** Cards to generate. Defaults to `PACK_CARD_COUNT`. */
  count?: number;
  /** Per-card weights (relative; normalised at draw time). */
  weights?: Record<RarityTier, number>;
  /** Floor tier: at least one slot holds this tier or better. Null = no floor. */
  guarantee?: RarityTier | null;
  /** Seed string; omit to mint from entropy. */
  seed?: string;
}

export interface GeneratedPack {
  /** The seed these rarities derive from. */
  seed: string;
  /** Rolled line-up in draw order (pre-sort), for audit. */
  requested: RarityTier[];
  /** Reveal line-up: guaranteed floor applied, sorted ascending. */
  rarities: RarityTier[];
  /** True when the guarantee upgraded a slot. */
  guaranteed: boolean;
}

/**
 * Generate one pack's rarity line-up.
 *
 * Pure and deterministic: the same seed always yields the same reveal. The
 * `requested` record preserves draw order for audit while `rarities` is
 * what the player sees — floor applied, ascending.
 */
export function generatePackRarities(input: GeneratePackInput = {}): GeneratedPack {
  const count = input.count ?? PACK_CARD_COUNT;
  const weights = input.weights ?? OFFICIAL_DROP_WEIGHTS;
  const seed =
    input.seed ??
    `${Date.now().toString(36)}-${Math.floor(Math.random() * 0xffffffff).toString(36)}`;
  const random = createRandom(hashSeed(seed));

  const rolled = Array.from({ length: Math.max(0, Math.floor(count)) }, () =>
    drawRarity(weights, random),
  );

  let guaranteed = false;
  let floored = rolled;
  if (input.guarantee !== null && input.guarantee !== undefined) {
    const before = [...rolled];
    floored = ensureMinimumRarity(rolled, input.guarantee, random);
    guaranteed = floored.some((tier, index) => tier !== before[index]);
  }

  const { tiers } = sortPackContents(floored, floored);
  return { seed, requested: rolled, rarities: tiers, guaranteed };
}
