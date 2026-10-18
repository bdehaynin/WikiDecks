/**
 * lib/server/pack-opener.ts
 * ---------------------------------------------------------------------------
 * Turns a pack definition + a seed into a concrete set of cards.
 *
 * ## Determinism and trust
 *
 * Rarity rolls and variants use a server-minted seed. Pack openings can add a
 * random Wikipedia discovery to the index before dealing; the granted card
 * ids are persisted by each route and are the source of truth for that draw.
 *
 * ## Rarity relaxation
 *
 * Draws bucket the whole catalogue by stored tier, so every bucket is
 * stocked on a healthy catalogue. A rolled tier can still come up empty
 * (scarce low tiers, thin catalogues): the draw walks *down* the ladder
 * toward Common and records what was actually delivered (`downgraded`).
 * Restocking (top-ups for thin tiers plus one fresh Wikipedia discovery)
 * runs in the background after dealing, so openings stay instant while the
 * catalogue keeps growing for future packs. Walking down only keeps the
 * advertised pack odds honest: players never receive a rarer card than
 * they paid odds for. When even the walk finds nothing (no card at or
 * below the request), the slot is left empty rather than upgraded - short
 * packs are honest, upgrades lie.
 */

// Deliberately *not* marked `server-only`: like `server/crafting.ts`, this
// module is imported by unit tests with mocked catalogue/minting, which the
// marker would forbid. It still only ever runs server-side (pack routes
// import it; no client component may).

import { randomUUID } from 'node:crypto';
import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import {
  createRandom,
  ensureMinimumRarity,
  STANDARD_BOOSTER_CARD_COUNT,
  STANDARD_BOOSTER_DEFINITION,
  STANDARD_BOOSTER_GUARANTEED_MINIMUM,
  getPack,
  hashSeed,
  rollBoosterRarities,
  rollPackRarities,
  type PackDefinition,
  type PackOpening,
} from '@/lib/packs';

import { getPackDrawPool, type DisplayCard } from './cards';
import { finalizePackLineup } from '@/lib/packs/generation';
import { getActiveSourceIndex } from './catalogue-source-index';
import { getSourceIndexArticleAtRank } from './catalogue-source-index';
import { getOrCreateWikiCard } from './wiki-card-resolver';
import { restockPackCatalogue, toPackDisplayCard } from './pack-resolver';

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
 * Tiers below the request fill in first (COMMON anchors the walk): a rolled
 * Common never becomes an Uncommon, let alone a Legendary. Only when no
 * unused copy exists at or below the request do already-pulled copies
 * recycle - again at or below the request, so duplicates keep the packed
 * odds honest too. Returns null only when the pool holds nothing at or
 * below the request at all (an empty tier the top-up could not mint for).
 */
function drawCard(
  desired: RarityTier,
  buckets: ReadonlyMap<RarityTier, DisplayCard[]>,
  used: Set<string>,
  random: () => number,
): { card: DisplayCard; tier: RarityTier } | null {
  const startIndex = RARITY_TIERS.indexOf(desired);

  // 1. Unused copies, desired tier first, then down toward Common.
  for (let i = startIndex; i >= 0; i -= 1) {
    const tier = RARITY_TIERS[i] as RarityTier;
    const candidates = (buckets.get(tier) ?? []).filter((card) => !used.has(card.id));
    if (candidates.length > 0) {
      return { card: randomItem(candidates, random), tier };
    }
  }

  // 2. Everything at or below the request is used: recycle a copy rather
  // than render an empty slot. Real packs contain duplicates, and a
  // same-or-lower duplicate keeps the published odds a lower bound.
  for (let i = startIndex; i >= 0; i -= 1) {
    const tier = RARITY_TIERS[i] as RarityTier;
    const candidates = buckets.get(tier) ?? [];
    if (candidates.length > 0) {
      return { card: randomItem(candidates, random), tier };
    }
  }

  return null;
}

/** Count local stock per tier for top-up planning. */
function countStock(cards: readonly { rarity: RarityTier }[]): Record<RarityTier, number> {
  const stock = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 0])) as Record<
    RarityTier,
    number
  >;
  for (const card of cards) stock[card.rarity] += 1;
  return stock;
}

/** Mint a fresh, human-readable seed. */
export function newPackSeed(): string {
  return randomUUID();
}

/** Mint cover for stockless rolled tiers, then deal from the grown pool. */
async function dealWithTopUps(
  pack: PackDefinition,
  seed: string,
  requestedRarities: RarityTier[],
  cards: DisplayCard[],
  random: () => number,
  catalogue: { source: PackOpening['source']; notice: string | null },
): Promise<PackOpening> {
  // Instant openings: deal from local stock only (walk-down for thin tiers,
  // short packs stay honest), and restock the catalogue in the background
  // for future packs. The response never waits on Wikipedia.
  void restockPackCatalogue(
    requestedRarities,
    countStock(cards),
    new Set(cards.map((card) => card.wikiTitle)),
  ).catch(() => undefined);
  return dealFromRarities(pack, seed, requestedRarities, cards, random, catalogue);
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
 * Open the standard booster: WikiMasters-matched rates with the guaranteed minimum.
 *
 * The standard booster is not a member of `PACKS` (it is never sold), so it
 * opens through its own definition rather than `openPack`.
 */
export async function openStandardBooster(seed: string = newPackSeed()): Promise<PackOpening> {
  const random = createRandom(hashSeed(`${STANDARD_BOOSTER_DEFINITION.id}:${seed}`));
  const requestedRarities = ensureMinimumRarity(
    rollBoosterRarities(STANDARD_BOOSTER_CARD_COUNT, random),
    STANDARD_BOOSTER_GUARANTEED_MINIMUM,
    random,
  );

  // The dense card-row slots are a cache of articles players have already
  // encountered. When the full source index is active, sample the actual
  // awarded titles from it by rarity and materialize those titles before the
  // opening is granted. This keeps the published rarity odds while letting
  // the playable catalogue grow from the complete eligible article set.
  const sourceIndex = await getActiveSourceIndex();
  if (sourceIndex) {
    const sourceRandom = createRandom(hashSeed(`${STANDARD_BOOSTER_DEFINITION.id}:${seed}:source-ranks`));
    const ranksByRarity = new Map<RarityTier, Set<number>>();
    const articles = await Promise.all(
      requestedRarities.map(async (rarity) => {
        const usedRanks = ranksByRarity.get(rarity) ?? new Set<number>();
        ranksByRarity.set(rarity, usedRanks);
        let rank = 0;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          rank = Math.floor(sourceRandom() * sourceIndex.counts[rarity]);
          if (!usedRanks.has(rank)) {
            usedRanks.add(rank);
            break;
          }
        }
        return getSourceIndexArticleAtRank(rarity, rank);
      }),
    );
    const results = await Promise.all(
      articles.map((article) =>
        article ? getOrCreateWikiCard(article.wikiTitle) : Promise.resolve(null),
      ),
    );
    const seenCardIds = new Set<string>();
    const picked: Array<{ card: DisplayCard; tier: RarityTier } | null> = [];
    for (let index = 0; index < requestedRarities.length; index += 1) {
      const requested = requestedRarities[index]!;
      const result = results[index];
      if (result?.kind === 'ok' && result.card.rarity === requested && !seenCardIds.has(result.card.id)) {
        seenCardIds.add(result.card.id);
        picked.push({ card: toPackDisplayCard(result.card), tier: requested });
      } else {
        picked.push(null);
      }
    }

    const missing = picked.some((entry) => entry === null);
    const fallback = missing
      ? await getPackDrawPool({
          seed: `${STANDARD_BOOSTER_DEFINITION.id}:${seed}:materialization-fallback`,
          maxCards: STANDARD_BOOSTER_CARD_COUNT,
        })
      : { cards: [], source: 'database' as const, notice: null };
    const fallbackBuckets = bucketByRarity(fallback.cards);
    const usedIds = new Set(picked.flatMap((entry) => (entry ? [entry.card.id] : [])));
    const dealt: DisplayCard[] = [];
    const delivered: RarityTier[] = [];

    for (let index = 0; index < requestedRarities.length; index += 1) {
      const direct = picked[index];
      if (direct) {
        dealt.push(direct.card);
        delivered.push(direct.tier);
        continue;
      }
      const replacement = drawCard(requestedRarities[index]!, fallbackBuckets, usedIds, random);
      if (!replacement) continue;
      usedIds.add(replacement.card.id);
      dealt.push(replacement.card);
      delivered.push(replacement.tier);
    }

    const ordered = finalizePackLineup(dealt, delivered, random);
    const orderedRequested = [...requestedRarities].sort(
      (a, b) => RARITY_TIERS.indexOf(a) - RARITY_TIERS.indexOf(b),
    );
    const catalogue = {
      source: fallback.source,
      notice: fallback.notice,
    };
    void restockPackCatalogue(
      requestedRarities,
      countStock([...fallback.cards, ...ordered.cards]),
      new Set([...fallback.cards, ...ordered.cards].map((card) => card.wikiTitle)),
    ).catch(() => undefined);

    return {
      pack: STANDARD_BOOSTER_DEFINITION,
      seed,
      cards: ordered.cards,
      requestedRarities: orderedRequested,
      deliveredRarities: ordered.tiers,
      variants: ordered.variants,
      downgraded: orderedRequested.some((rarity, i) => rarity !== ordered.tiers[i]),
      source: catalogue.source,
      notice: catalogue.notice,
    };
  }

  const catalogue = await getPackDrawPool({
    seed: `${STANDARD_BOOSTER_DEFINITION.id}:${seed}`,
    maxCards: STANDARD_BOOSTER_CARD_COUNT,
  });

  if (catalogue.cards.length === 0) {
    return {
      pack: STANDARD_BOOSTER_DEFINITION,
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

  return dealWithTopUps(
    STANDARD_BOOSTER_DEFINITION,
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
    const drawn = drawCard(desired, buckets, used, random);
    // An unfillable slot is skipped, not fatal: later requests still deal,
    // and the `downgraded` flag below records the shortfall honestly.
    if (!drawn) continue;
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
  const catalogue = await getPackDrawPool({
    seed: `${definition.id}:${seed}`,
    maxCards: definition.cardCount,
  });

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
  return dealWithTopUps(definition, seed, requestedRarities, catalogue.cards, random, catalogue);
}
