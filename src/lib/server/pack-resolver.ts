/**
 * lib/server/pack-resolver.ts
 * ---------------------------------------------------------------------------
 * On-demand top-ups for booster openings: when a rolled rarity has no
 * local stock, mint a Wikipedia card into that tier instead of downgrading.
 *
 * Rules that keep the economy honest:
 *
 * - Local stock always wins, but "stock" means a healthy pool, not a single
 *   card: minting covers any requested tier below `MIN_STOCK_PER_TIER`, not
 *   only tiers with zero unused local cards. A tier that stops minting the
 *   moment it has one card never grows past that one card, and every later
 *   pack re-deals the same few titles - the catalogue is meant to approach
 *   the full span of English Wikipedia through ordinary play, not freeze at
 *   the curated seed. A minted card whose natural rarity misses the target
 *   is discarded (never force-assigned - rarity stays readership-derived,
 *   so outcomes can never be forced all-Legendary).
 * - Bounded: at most `MAX_MINTS_PER_OPENING` slots mint per opening, each
 *   from at most `MAX_MINT_CANDIDATES` random titles. Exhaustion falls
 *   through to the existing walk-down draw unchanged.
 * - Outside money transactions: routes top up *before* opening the coin
 *   transaction (network I/O must never hold one open). Minted cards persist
 *   as ordinary upserted `Card` rows, and the purchase record keeps naming
 *   every granted card - the audit trail is unchanged, only longer.
 * - One row per title ever: repeats converge on the stored card through
 *   `getOrCreateWikiCard`, and duplicates inside one opening are skipped.
 *
 * Deliberately *not* marked `server-only`: like `server/crafting.ts` and
 * `server/wiki-card-resolver.ts`, this module is imported by unit tests
 * with mocked Wikipedia/resolver. It still only ever runs server-side.
 */

import { RARITY_SLUGS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { randomInt } from 'node:crypto';
import type { DisplayCard } from '@/lib/card-types';
import { fetchRandomTitles } from '@/lib/wikipedia';
import { getOrCreateWikiCard } from './wiki-card-resolver';
import { getActiveSourceIndex, sampleSourceIndexArticle } from './catalogue-source-index';

/** Random-title candidates examined per missing slot. */
export const MAX_MINT_CANDIDATES = 8;
/** Bound the extra discovery lookup on a normally stocked opening. */
export const MAX_PACK_DISCOVERY_CANDIDATES = 5;
/** Minted slots per opening (bounds upstream latency). */
export const MAX_MINTS_PER_OPENING = 5;
/**
 * Local cards a tier needs before top-ups stop targeting it. Set above the
 * draw pool's per-tier sample size (`MAX_PACK_DRAW_CANDIDATES` in
 * `server/cards.ts`, currently 15) so a "stocked" tier still deals real
 * variety instead of the same handful of cards every time.
 */
export const MIN_STOCK_PER_TIER = 25;

/**
 * Which requested tiers need minting: distinct tiers, ladder order, below
 * `MIN_STOCK_PER_TIER`. A tier at or above the floor already has enough
 * local variety and draws locally without minting.
 */
export function planPackTopUps(
  requested: readonly RarityTier[],
  stockByTier: Record<RarityTier, number>,
): RarityTier[] {
  const missing = new Set<RarityTier>();
  for (const tier of requested) {
    if ((stockByTier[tier] ?? 0) < MIN_STOCK_PER_TIER) missing.add(tier);
  }
  return RARITY_TIERS.filter((tier) => missing.has(tier));
}

/** Minted card in the shape pack grids and grant code consume. */
export function toPackDisplayCard(card: {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  /** Article lead; always present on freshly minted cards. */
  extract?: string;
  imageUrl: string | null;
  pageUrl: string;
  rarity: RarityTier;
  rarityLabel: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  categories: string[];
  isSensitive: boolean;
}): DisplayCard {
  return {
    ...card,
    raritySlug: RARITY_SLUGS[card.rarity],
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

/**
 * Mint one card naturally landing in `tier`, or null when the bounded
 * lottery finds none. `usedWikiTitles` guards the opening against dealing
 * the same fresh article twice.
 */
export async function mintCardForTier(
  tier: RarityTier,
  usedWikiTitles: Set<string>,
  chooseRank = randomInt,
): Promise<DisplayCard | null> {
  let titles: string[];
  try {
    const source = await getActiveSourceIndex();
    if (source) {
      titles = [];
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const article = await sampleSourceIndexArticle(tier, chooseRank);
        if (article && !usedWikiTitles.has(article.wikiTitle)) titles.push(article.wikiTitle);
      }
    } else {
      titles = await fetchRandomTitles(MAX_MINT_CANDIDATES);
    }
  } catch {
    return null;
  }

  for (const title of titles) {
    let result;
    try {
      result = await getOrCreateWikiCard(title);
    } catch {
      continue;
    }
    if (result.kind !== 'ok' || result.card.rarity !== tier) continue;
    if (usedWikiTitles.has(result.card.wikiTitle)) continue;
    usedWikiTitles.add(result.card.wikiTitle);
    // Audit trail needs no log line: the minted row persists as an ordinary
    // upserted Card (fresh `defAt`) and the purchase record names every
    // granted card id, minted or not.
    return toPackDisplayCard(result.card);
  }
  return null;
}

/**
 * Discover one fresh article for an opening, when its natural rarity matches
 * a rolled slot. The rarity is never changed to fit the pack; a miss simply
 * falls back to the indexed catalogue. This keeps the pack odds intact while
 * letting ordinary openings steadily add eligible English Wikipedia pages.
 */
export async function mintPackDiscoveryCard(
  requested: readonly RarityTier[],
  alreadyInPool: ReadonlySet<string>,
): Promise<DisplayCard | null> {
  if (requested.length === 0) return null;

  let titles: string[];
  try {
    const source = await getActiveSourceIndex();
    if (source) {
      titles = [];
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const tier = requested[randomInt(requested.length)]!;
        const article = await sampleSourceIndexArticle(tier);
        if (article && !alreadyInPool.has(article.wikiTitle)) titles.push(article.wikiTitle);
      }
    } else {
      titles = await fetchRandomTitles(MAX_PACK_DISCOVERY_CANDIDATES);
    }
  } catch {
    return null;
  }

  for (const title of titles) {
    let result;
    try {
      result = await getOrCreateWikiCard(title);
    } catch {
      continue;
    }
    if (result.kind !== 'ok' || alreadyInPool.has(result.card.wikiTitle)) continue;
    if (!requested.includes(result.card.rarity)) continue;
    return toPackDisplayCard(result.card);
  }
  return null;
}

/**
 * Fill every stockless requested tier (up to the per-opening cap).
 * Failures are silent by contract: the caller deals from whatever the
 * pool holds afterwards, walking down exactly like before.
 */
export async function ensurePackStock(
  requested: readonly RarityTier[],
  stockByTier: Record<RarityTier, number>,
): Promise<{ minted: DisplayCard[] }> {
  const missing = planPackTopUps(requested, stockByTier).slice(0, MAX_MINTS_PER_OPENING);
  const minted: DisplayCard[] = [];
  const usedWikiTitles = new Set<string>();
  for (const tier of missing) {
    const card = await mintCardForTier(tier, usedWikiTitles);
    if (card) {
      minted.push(card);
      stockByTier = { ...stockByTier, [tier]: (stockByTier[tier] ?? 0) + 1 };
    }
  }
  return { minted };
}

/** When the running restock of this server began, 0 when there is none. */
let restockingSince = 0;
/** A restock cut short (the server was put to sleep) stops counting after this. */
const RESTOCK_MAX_MS = 60_000;

/**
 * Background catalogue restock for pack openings.
 *
 * Openings deal from local stock only (walk-down/short-pack, both honest),
 * so the response never waits on Wikipedia: top-ups and the fresh discovery
 * mint here, persist as ordinary rows through `getOrCreateWikiCard`, and
 * serve *future* packs. Never throws into the caller - a failed restock
 * only slows catalogue growth. Callers fire-and-forget it (`void ... .catch`)
 * after dealing.
 *
 * One at a time per server: requests to Wikipedia leave in a single line, and a
 * restock for each of many packs opened together would make every player behind
 * them wait for the daily check-in and the battle.
 */
export async function restockPackCatalogue(
  requested: readonly RarityTier[],
  stockByTier: Record<RarityTier, number>,
  poolTitles: ReadonlySet<string>,
): Promise<void> {
  const now = Date.now();
  if (now - restockingSince < RESTOCK_MAX_MS) return;
  restockingSince = now;
  try {
    const { minted } = await ensurePackStock(requested, stockByTier);
    const titles = new Set(poolTitles);
    for (const card of minted) titles.add(card.wikiTitle);
    await mintPackDiscoveryCard(requested, titles);
  } finally {
    if (restockingSince === now) restockingSince = 0;
  }
}
