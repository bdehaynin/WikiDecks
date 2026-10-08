/**
 * lib/server/pack-opener.ts
 * ---------------------------------------------------------------------------
 * Turns a pack definition + a seed into a concrete set of cards.
 *
 * ## Determinism and trust
 *
 * The seed is the only thing shared with the client, and every draw is
 * reproducible from it (`lib/packs.ts`). That is what stops a "reveal my
 * cards" endpoint from being re-rolled for free by refreshing the page.
 *
 * The flip side is that a seed is *not* proof of anything. When a pack is
 * actually purchased, the server must re-derive the cards from its own seed
 * record rather than trusting seed values sent by the browser. That purchase
 * path is not built yet (see README > Known gaps); this module is the piece
 * that path will call.
 *
 * ## Rarity relaxation
 *
 * A pool can be empty at the top tiers — nothing in a 90-card pool may
 * currently be Legendary. Rather than fail the opening or hand out a Common
 * while labelling it Legendary, the opener walks *down* the ladder and records
 * what was actually delivered (`downgraded`). Walking down only keeps the
 * advertised pack odds honest: players never receive a rarer card than they
 * paid odds for.
 */

import 'server-only';

import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import {
  createRandom,
  ensureMinimumRarity,
  FREE_BOOSTER_CARD_COUNT,
  FREE_BOOSTER_DEFINITION,
  FREE_BOOSTER_GUARANTEED_MINIMUM,
  getPack,
  hashSeed,
  rollBoosterRarities,
  rollPackRarities,
  type PackDefinition,
  type PackOpening,
} from '@/lib/packs';

import { getCatalogueCards, type DisplayCard } from './cards';
import { finalizePackLineup } from '@/lib/packs/generation';

export type { PackOpening } from '@/lib/packs';

/** Group cards into `Map<rarity, cards>` preserving input order per bucket. */
function bucketByRarity(cards: readonly DisplayCard[]): Map<RarityTier, DisplayCard[]> {
  const buckets = new Map<RarityTier, DisplayCard[]>();
  for (const card of cards) {
    const bucket = buckets.get(card.rarity);
    if (bucket) bucket.push(card);
    else buckets.set(card.rarity, [card]);
  }
  return buckets;
}

function randomItem<T>(items: readonly T[], random: () => number): T {
  const index = Math.min(Math.floor(random() * items.length), items.length - 1);
  return items[index] as T;
}

/**
 * Pick one unused card at or below `desired`.
 *
 * Falls back to any unused card when the ladder is exhausted, and finally to
 * recycling a card already pulled — real packs do contain duplicates, and
 * showing one beats rendering an empty slot.
 */
function drawCard(
  desired: RarityTier,
  buckets: ReadonlyMap<RarityTier, DisplayCard[]>,
  used: Set<string>,
  everyCard: readonly DisplayCard[],
  random: () => number,
): { card: DisplayCard; tier: RarityTier } | null {
  const startIndex = RARITY_TIERS.indexOf(desired);

  // 1. Walk down from the desired tier.
  for (let i = startIndex; i < RARITY_TIERS.length; i += 1) {
    const tier = RARITY_TIERS[i] as RarityTier;
    const candidates = (buckets.get(tier) ?? []).filter((card) => !used.has(card.id));
    if (candidates.length > 0) {
      return { card: randomItem(candidates, random), tier };
    }
  }

  // 2. Ladder exhausted: take any unused card regardless of tier.
  const spare = everyCard.filter((card) => !used.has(card.id));
  if (spare.length > 0) {
    const card = randomItem(spare, random);
    return { card, tier: card.rarity };
  }

  // 3. Everything is used: recycle.
  if (everyCard.length > 0) {
    const card = randomItem(everyCard, random);
    return { card, tier: card.rarity };
  }

  return null;
}

/** Mint a fresh, human-readable seed. */
export function newPackSeed(): string {
  const random = Math.floor(Math.random() * 0xffffffff).toString(36);
  const stamp = Date.now().toString(36);
  return `${stamp}-${random}`;
}

/**
 * Open a pack.
 *
 * @param packId one of the ids in `PACKS`
 * @param seed   omit to mint a new one; pass an existing seed to reproduce a
 *               previous opening exactly
 */
export async function openPack(packId: string, seed: string = newPackSeed()): Promise<PackOpening> {
  return openPackFromDefinition(getPack(packId), seed);
}

/**
 * Open the free booster: official drop rates with the guaranteed minimum.
 *
 * The free booster is not a member of `PACKS` (it is never sold), so it
 * opens through its own definition rather than `openPack`.
 */
export async function openFreeBooster(seed: string = newPackSeed()): Promise<PackOpening> {
  const catalogue = await getCatalogueCards(FREE_BOOSTER_CARD_COUNT * 2);

  if (catalogue.cards.length === 0) {
    return {
      pack: FREE_BOOSTER_DEFINITION,
      seed,
      cards: [],
      deliveredRarities: [],
      requestedRarities: [],
      variants: [],
      downgraded: false,
      source: catalogue.source,
      notice:
        catalogue.notice ??
        'The card catalogue is empty. Run `npm run db:seed` to generate cards from Wikipedia.',
    };
  }

  const random = createRandom(hashSeed(`${FREE_BOOSTER_DEFINITION.id}:${seed}`));
  const requestedRarities = ensureMinimumRarity(
    rollBoosterRarities(FREE_BOOSTER_CARD_COUNT, random),
    FREE_BOOSTER_GUARANTEED_MINIMUM,
    random,
  );

  return dealFromRarities(
    FREE_BOOSTER_DEFINITION,
    seed,
    requestedRarities,
    catalogue.cards,
    random,
    catalogue,
  );
}

/**
 * Shared dealing: draw concrete cards for rolled rarities with the
 * walk-down-the-ladder rule from `drawCard`.
 *
 * The reveal is sorted ascending by tier (C → L): pairs are ordered together
 * so `cards[i]`, `deliveredRarities[i]` and `requestedRarities[i]` stay
 * aligned and the downgrade check below keeps comparing like with like.
 */
function dealFromRarities(
  pack: PackDefinition,
  seed: string,
  requestedRarities: RarityTier[],
  everyCard: DisplayCard[],
  random: () => number,
  catalogue: { source: PackOpening['source']; notice: string | null },
): PackOpening {
  const buckets = bucketByRarity(everyCard);
  const used = new Set<string>();
  const cards: DisplayCard[] = [];
  const deliveredRarities: RarityTier[] = [];

  for (const desired of requestedRarities) {
    const drawn = drawCard(desired, buckets, used, everyCard, random);
    if (!drawn) break;
    used.add(drawn.card.id);
    cards.push(drawn.card);
    deliveredRarities.push(drawn.tier);
  }

  const orderedCards = finalizePackLineup(cards, deliveredRarities, random);
  const orderedRequested = [...requestedRarities].sort(
    (a, b) => RARITY_TIERS.indexOf(a) - RARITY_TIERS.indexOf(b),
  );

  return {
    pack,
    seed,
    cards: orderedCards.cards,
    requestedRarities: orderedRequested,
    deliveredRarities: orderedCards.tiers,
    variants: orderedCards.variants,
    downgraded: orderedRequested.some((rarity, index) => rarity !== orderedCards.tiers[index]),
    source: catalogue.source,
    notice: catalogue.notice,
  };
}
/**
 * Open a pack from its definition: the shared entry for `openPack` and any
 * future non-`PACKS` definitions.
 */
export async function openPackFromDefinition(
  definition: PackDefinition,
  seed: string = newPackSeed(),
): Promise<PackOpening> {
  const catalogue = await getCatalogueCards(definition.cardCount * 2);

  if (catalogue.cards.length === 0) {
    return {
      pack: definition,
      seed,
      cards: [],
      deliveredRarities: [],
      requestedRarities: [],
      variants: [],
      downgraded: false,
      source: catalogue.source,
      notice:
        catalogue.notice ??
        'The card catalogue is empty. Run `npm run db:seed` to generate cards from Wikipedia.',
    };
  }

  const random = createRandom(hashSeed(`${definition.id}:${seed}`));
  const requestedRarities = rollPackRarities(definition, random);
  return dealFromRarities(definition, seed, requestedRarities, catalogue.cards, random, catalogue);
}
