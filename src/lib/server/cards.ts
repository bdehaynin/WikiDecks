/**
 * lib/server/cards.ts
 * ---------------------------------------------------------------------------
 * Server-only card catalogue and collection queries.
 *
 * ## Why cards are read from the database, not from Wikipedia
 *
 * Generating a card costs two HTTP requests per article. Doing that inside a
 * page render would make `/collection` take tens of seconds and would hammer
 * the Wikimedia APIs on every request. The correct shape is:
 *
 *   Wikipedia  --(once, offline)-->  Card rows  -->  instant reads at request time
 *
 * `npm run db:seed` performs the one-time generation. Everything else reads
 * the `Card` table.
 *
 * ## Graceful degradation
 *
 * A fresh clone has no database, and reviewers should still be able to run the
 * app. When Postgres is unreachable this module transparently falls back to
 * live-fetching a small curated slice and reports `source: 'catalogue'`, so
 * the UI can tell the truth about what it is showing.
 */

import 'server-only';

import { wikipediaArticleUrl } from '@/lib/card-details';
import {
  computePower,
  RARITY_LABELS,
  RARITY_SLUGS,
  RARITY_TIERS,
  rarityRank,
  type RarityTier,
} from '@/lib/scoring';
import type { CardCollection, DisplayCard } from '@/lib/card-types';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { createRandom, hashSeed } from '@/lib/packs';
import { prisma } from '@/lib/prisma';
import { isShareableCardId } from '@/lib/share';
import { ensureCatalogueDerivedData } from './catalogue-maintenance';
import { CARD_FACE_SELECT } from './card-face-select';
import { selectLandingShowcase } from '@/lib/landing-cards';
import landingSnapshot from '@/data/landing-cards.json';
import type { CardProfile } from '@/lib/wikipedia';
import { getEnvironmentCardProfiles as getCardProfiles } from './environment-card-profiles';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Re-exported so callers can import everything card-shaped from one place. */
export type { CardCollection, DisplayCard } from '@/lib/card-types';

export interface CollectionFilters {
  rarity?: RarityTier | null;
  search?: string | null;
  favoritesOnly?: boolean;
  userId?: string | null;
}

// ---------------------------------------------------------------------------
// Catalogue source (live Wikipedia fallback)
// ---------------------------------------------------------------------------

/**
 * Used only when the database is unavailable. Kept short on purpose: each
 * title costs two API requests, so a long list would make the first render
 * painfully slow on a fresh clone.
 */
export const LIVE_FALLBACK_TITLES: readonly string[] = [
  'Ada Lovelace',
  'Alan Turing',
  'Dune (novel)',
  'Ruby (programming language)',
  'Antikythera mechanism',
  'Voyager 1',
  'Grace Hopper',
  'Jurassic Park (film)',
  'Casablanca (film)',
  'Ludwig van Beethoven',
  'Jazz',
  'Hedy Lamarr',
  'The Fellowship of the Ring',
  'Compact Disc',
  'Enigma machine',
  'Sagrada Família',
];

const CATALOGUE_CACHE_TTL_MS = 5 * 60 * 1000;

let liveCatalogueCache: { at: number; cards: DisplayCard[] } | null = null;

async function loadLiveCatalogue(): Promise<DisplayCard[]> {
  const now = Date.now();
  if (liveCatalogueCache && now - liveCatalogueCache.at < CATALOGUE_CACHE_TTL_MS) {
    return liveCatalogueCache.cards;
  }

  const profiles = await getCardProfiles(LIVE_FALLBACK_TITLES);
  const cards = profiles
    .filter((profile): profile is CardProfile => profile !== null)
    .map(toDisplayCard);

  liveCatalogueCache = { at: now, cards };
  return cards;
}

export function toDisplayCard(profile: CardProfile): DisplayCard {
  // Legal override wins over the scraped thumbnail; see artwork-overrides.ts.
  const art = resolveCardImage({
    wikiTitle: profile.wikiTitle,
    customImageUrl: profile.customImageUrl,
    imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
  });
  return {
    id: profile.wikiTitle,
    wikiTitle: profile.wikiTitle,
    displayTitle: profile.displayTitle,
    snippet: profile.description,
    extract: profile.extract,
    imageUrl: art.url,
    rarity: profile.rarity,
    rarityLabel: profile.rarityLabel,
    raritySlug: profile.raritySlug,
    atk: profile.atk,
    def: profile.def,
    qScore: profile.qScore,
    power: profile.power,
    pageviews: profile.pageviews,
    categories: profile.categories,
    pageUrl: profile.pageUrl,
    isFavorite: false,
    acquiredAt: null,
    degraded: profile.degraded,
  };
}

/** Rehydrate a stored `Card` row into the same shape the UI consumes. */
function rowToDisplayCard(row: {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  extract?: string;
  imageUrl: string | null;
  customImageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  qScore?: number | null;
  pageviews: number;
  categories: string[];
  pageUrl: string | null;
  isFavorite: boolean;
  acquiredAt: Date | null;
  isSensitive?: boolean;
  firstPulledBy?: { id: string; username: string } | null;
  firstPulledByDeletedName?: string | null;
  firstPulledAt?: Date | null;
}): DisplayCard {
  // DB custom value first, then the override map, then the scraped thumbnail.
  const art = resolveCardImage({
    wikiTitle: row.wikiTitle,
    customImageUrl: row.customImageUrl,
    imageUrl: row.imageUrl,
  });
  return {
    id: row.id,
    wikiTitle: row.wikiTitle,
    displayTitle: row.displayTitle,
    snippet: row.snippet,
    extract: row.extract,
    imageUrl: art.url,
    rarity: row.rarity,
    rarityLabel: RARITY_LABELS[row.rarity],
    raritySlug: RARITY_SLUGS[row.rarity],
    atk: row.atk,
    def: row.def,
    qScore: row.qScore,
    // Recomputed rather than read from a stored column, so power stays
    // consistent with `computeCardStats` if the rarity weights are re-tuned.
    power: computePower(row.atk, row.def, row.rarity),
    pageviews: row.pageviews,
    categories: row.categories,
    pageUrl: row.pageUrl ?? wikipediaArticleUrl(row.wikiTitle),
    isFavorite: row.isFavorite,
    isSensitive: row.isSensitive,
    firstPulledByUserId: row.firstPulledBy?.id ?? null,
    firstPulledByUsername: row.firstPulledBy?.username ?? row.firstPulledByDeletedName ?? null,
    firstPulledAt: row.firstPulledAt?.toISOString() ?? null,
    acquiredAt: row.acquiredAt?.toISOString() ?? null,
    degraded: [],
  };
}

// ---------------------------------------------------------------------------
// Database availability
// ---------------------------------------------------------------------------

let dbAvailability: { until: number; available: boolean } | null = null;

const AVAILABLE_KEPT_MS = 60_000;
/**
 * A failed call takes as long as the TCP connect timeout, so the next requests do not each wait
 * for one. Short, because a missed answer is mostly one dropped connection: kept for a minute, it
 * refused every pack of that minute, the "try again" ones too.
 */
const UNAVAILABLE_KEPT_MS = 3_000;

/** Probe the database once and remember the answer for a while. */
async function isDatabaseAvailable(): Promise<boolean> {
  if (dbAvailability && Date.now() < dbAvailability.until) return dbAvailability.available;

  let available = false;
  if (process.env.DATABASE_URL) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      available = true;
    } catch {
      available = false;
    }
  }

  const kept = available ? AVAILABLE_KEPT_MS : UNAVAILABLE_KEPT_MS;
  dbAvailability = { until: Date.now() + kept, available };
  return available;
}

// ---------------------------------------------------------------------------
// Public queries
// ---------------------------------------------------------------------------

/**
 * Cards used as the source pool for booster packs.
 *
 * Prefers the database (fast, pre-generated). Falls back to a live slice so
 * `/pack` is still demonstrable on a fresh clone.
 */
export async function getCatalogueCards(limit: number): Promise<CardCollection> {
  if (await isDatabaseAvailable()) {
    try {
      const rows = await prisma.card.findMany({
        take: limit,
        select: CARD_FACE_SELECT,
        orderBy: [{ rarity: 'desc' }, { pageviews: 'desc' }],
      });

      if (rows.length > 0) {
        return {
          cards: rows.map((row) =>
            rowToDisplayCard({ ...row, isFavorite: false, acquiredAt: null }),
          ),
          source: 'database',
          totalCount: rows.length,
          notice: null,
        };
      }
    } catch {
      // Fall through to the live path.
    }
  }

  try {
    const cards = await loadLiveCatalogue();
    return {
      cards: cards.slice(0, limit),
      source: 'catalogue',
      totalCount: cards.length,
      notice:
        'No database connected - showing a live sample fetched from Wikipedia. Run `npm run db:seed` to build the full catalogue.',
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      cards: [],
      source: 'catalogue',
      totalCount: 0,
      notice: `Could not load any cards. ${message}`,
    };
  }
}

/** Curated marketing cards with genuine catalogue rarities, independent of popularity ranking. */
export async function getLandingCards(): Promise<{
  carousel: DisplayCard[];
  features: DisplayCard[];
}> {
  // The landing page is a public marketing surface. Its curated static
  // snapshot keeps first paint independent of database availability and
  // latency; the card catalog remains the source of truth in signed-in views.
  const fallback = landingSnapshot.map((row) =>
    rowToDisplayCard({
      ...row,
      rarity: row.rarity as RarityTier,
      // Never shown there, and the page is the first thing a visitor downloads.
      categories: [],
      isFavorite: false,
      acquiredAt: null,
    }),
  );
  return selectLandingShowcase(fallback);
}

/** One minted catalogue card for its public share page, or null. */
export async function getShareCard(id: string): Promise<DisplayCard | null> {
  if (!isShareableCardId(id)) return null;
  const row = await prisma.card.findUnique({
    where: { id },
    // One large card, so the article's opening paragraph fits on it.
    select: { ...CARD_FACE_SELECT, extract: true },
  });
  return row ? rowToDisplayCard({ ...row, isFavorite: false, acquiredAt: null }) : null;
}

/** Catalogue cards by id, in the order asked for; ids that are gone are left out. */
export async function getCardsByIds(ids: readonly string[]): Promise<DisplayCard[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.card.findMany({
    where: { id: { in: [...ids] } },
    select: { ...CARD_FACE_SELECT, extract: true },
  });
  const byId = new Map(
    rows.map((row) => [row.id, rowToDisplayCard({ ...row, isFavorite: false, acquiredAt: null })]),
  );
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Highest-impact cards for the home dashboard. */
export async function getFeaturedCards(limit = 4): Promise<DisplayCard[]> {
  const result = await getCatalogueCards(Math.max(limit * 4, 16));
  return [...result.cards]
    .sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity) || b.power - a.power)
    .slice(0, limit);
}

const MAX_PACK_DRAW_CANDIDATES = 15;

/** Select distinct uniform integer ranks from a dense per-rarity slot range. */
export function packDrawSlots(
  seed: string,
  rarity: RarityTier,
  rarityCount: number,
  maxCards: number,
): number[] {
  const count = Math.max(0, Math.floor(rarityCount));
  if (count === 0) return [];

  const limit = Math.min(MAX_PACK_DRAW_CANDIDATES, Math.max(1, Math.floor(maxCards)));
  if (count <= limit) return Array.from({ length: count }, (_, index) => index);

  const random = createRandom(hashSeed(`pack-draw-slots:${rarity}:${seed}`));
  const slots = new Set<number>();
  while (slots.size < limit) slots.add(Math.floor(random() * count));
  return [...slots];
}

/**
 * Uniform seeded sample for pack draws.
 *
 * Dense per-rarity slot ranges let the seeded sampler choose exact integer
 * ranks uniformly, then resolve those ranks through the composite primary
 * key. This transfers no more than the pack's slot count per tier without
 * favoring cards near a UUID cursor. If the database is configured but its
 * required migration/query fails, fail closed rather than truncating the pool.
 */
export async function getPackDrawPool(options: {
  seed: string;
  maxCards: number;
}): Promise<CardCollection> {
  const candidateLimit = Math.min(
    MAX_PACK_DRAW_CANDIDATES,
    Math.max(1, Math.floor(options.maxCards)),
  );
  if (await isDatabaseAvailable()) {
    // Pushed (never migrated) databases miss the slot/counter rows and the
    // maintenance triggers: heal them before drawing.
    await ensureCatalogueDerivedData();
    const counts = await prisma.$queryRaw<Array<{ rarity: RarityTier; count: number }>>`
      SELECT "rarity", "nextSlot" AS count
      FROM "pack_draw_counters"
    `;
    const countByRarity = new Map(counts.map(({ rarity, count }) => [rarity, count]));
    const sampledSlots = RARITY_TIERS.map((rarity) =>
      packDrawSlots(options.seed, rarity, countByRarity.get(rarity) ?? 0, candidateLimit),
    );
    const [common, pc, rare, superRare, ultraRare, legendary] = sampledSlots;
    const rows = await prisma.$queryRaw<
      Array<{
        id: string;
        wikiTitle: string;
        displayTitle: string;
        snippet: string;
        extract: string;
        imageUrl: string | null;
        customImageUrl: string | null;
        rarity: RarityTier;
        atk: number;
        def: number;
        pageviews: number;
        categories: string[];
        pageUrl: string | null;
        isSensitive: boolean;
      }>
    >`
      WITH sampled_slots(rarity, slot) AS (
        SELECT 'COMMON'::"Rarity", unnest(${common}::integer[])
        UNION ALL SELECT 'PC'::"Rarity", unnest(${pc}::integer[])
        UNION ALL SELECT 'RARE'::"Rarity", unnest(${rare}::integer[])
        UNION ALL SELECT 'SUPER_RARE'::"Rarity", unnest(${superRare}::integer[])
        UNION ALL SELECT 'ULTRA_RARE'::"Rarity", unnest(${ultraRare}::integer[])
        UNION ALL SELECT 'LEGENDARY'::"Rarity", unnest(${legendary}::integer[])
      )
      SELECT c.id,
             c."wikiTitle",
             c."displayTitle",
             c.snippet,
             c.extract,
             c."imageUrl",
             c."customImageUrl",
             c.rarity,
             c.atk,
             c.def,
             c.pageviews,
             c.categories,
             c."pageUrl",
             c."isSensitive"
      FROM sampled_slots sampled
      JOIN "pack_draw_slots" draw_slot
        ON draw_slot.rarity = sampled.rarity AND draw_slot.slot = sampled.slot
      JOIN cards c ON c.id = draw_slot."cardId"
      ORDER BY sampled.rarity, sampled.slot
    `;
    return {
      cards: rows.map((row) => rowToDisplayCard({ ...row, isFavorite: false, acquiredAt: null })),
      source: 'database',
      totalCount: rows.length,
      notice: null,
      stockByTier: Object.fromEntries(countByRarity),
    };
  }

  // The live sample is for a copy of the code without a database. Its cards cannot be given to a
  // player, and it costs 32 requests to Wikipedia.
  if (process.env.DATABASE_URL) {
    return {
      cards: [],
      source: 'catalogue',
      totalCount: 0,
      notice: 'The database did not answer.',
    };
  }
  return getCatalogueCards(200);
}

/**
 * A player's collection, filtered by rarity and free-text search.
 *
 * Search matches the display title, the wiki title or the snippet,
 * case-insensitively.
 */
export async function getCollectionCards(filters: CollectionFilters = {}): Promise<CardCollection> {
  const { rarity, search, favoritesOnly = false, userId } = filters;

  if (!(await isDatabaseAvailable())) {
    const cards = await getCatalogueCards(200);
    return {
      ...cards,
      cards: applyFilters(cards.cards, { rarity, search, favoritesOnly }),
    };
  }

  try {
    const rows = await prisma.userCard.findMany({
      where: {
        userId: userId ?? undefined,
        isFavorite: favoritesOnly || undefined,
        ...(rarity ? { card: { rarity } } : {}),
        ...(search
          ? {
              OR: [
                { card: { displayTitle: { contains: search, mode: 'insensitive' } } },
                { card: { wikiTitle: { contains: search, mode: 'insensitive' } } },
                { card: { snippet: { contains: search, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      include: { card: { select: CARD_FACE_SELECT } },
      orderBy: { acquiredAt: 'desc' },
      take: 200,
    });

    const total = await prisma.userCard.count({
      where: { userId: userId ?? undefined },
    });

    return {
      cards: rows.map((row) =>
        rowToDisplayCard({ ...row.card, isFavorite: row.isFavorite, acquiredAt: row.acquiredAt }),
      ),
      source: 'database',
      totalCount: total,
      notice: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      cards: [],
      source: 'database',
      totalCount: 0,
      notice: `Could not read your collection: ${message}`,
    };
  }
}

/** In-memory filtering, used for the live-catalogue fallback path. */
function applyFilters(
  cards: readonly DisplayCard[],
  filters: { rarity?: RarityTier | null; search?: string | null; favoritesOnly?: boolean },
): DisplayCard[] {
  const search = filters.search?.trim().toLowerCase() ?? '';

  return cards.filter((card) => {
    if (filters.rarity && card.rarity !== filters.rarity) return false;
    if (filters.favoritesOnly && !card.isFavorite) return false;
    if (search) {
      const haystack = `${card.displayTitle} ${card.wikiTitle} ${card.snippet}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/**
 * Create or refresh the `Card` row for a freshly generated profile.
 *
 * `wikiTitle` is unique, so a re-run of the seed updates stats in place
 * instead of creating duplicates - Wikipedia metrics change constantly and
 * players' collections must survive a refresh.
 */
export async function upsertCardFromProfile(profile: CardProfile) {
  if (!(await isDatabaseAvailable())) {
    throw new Error('Database is not available; cannot persist cards.');
  }

  return prisma.card.upsert({
    where: { wikiTitle: profile.wikiTitle },
    create: {
      wikiTitle: profile.wikiTitle,
      displayTitle: profile.displayTitle,
      snippet: profile.description,
      extract: profile.extract,
      imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
      // Persist the legal override alongside the scraped thumbnail so reads
      // never need the override map. Refresh on re-seed without blanking a
      // hand-curated DB value (same rule as prisma/seed.ts).
      customImageUrl: profile.customImageUrl,
      isCustomArtwork: profile.isCustomArtwork,
      rarity: profile.rarity,
      articleBytes: profile.metrics?.sizeBytes,
      qScore: profile.qScore ?? 25,
      qualitySource: profile.qualitySource ?? 'fallback',
      revisionId: profile.revisionId ?? null,
      statsVersion: 2,
      atk: profile.atk,
      def: profile.def,
      pageviews: profile.pageviews,
      categories: profile.categories,
      wikibaseItem: profile.wikibaseItem,
      pageUrl: profile.pageUrl,
      defAt: new Date(),
    },
    update: {
      displayTitle: profile.displayTitle,
      snippet: profile.description,
      extract: profile.extract,
      imageUrl: profile.thumbnailUrl ?? profile.imageUrl,
      ...(profile.customImageUrl
        ? { customImageUrl: profile.customImageUrl, isCustomArtwork: true }
        : {}),
      rarity: profile.rarity,
      articleBytes: profile.metrics?.sizeBytes,
      qScore: profile.qScore ?? 25,
      qualitySource: profile.qualitySource ?? 'fallback',
      revisionId: profile.revisionId ?? null,
      statsVersion: 2,
      atk: profile.atk,
      def: profile.def,
      pageviews: profile.pageviews,
      categories: profile.categories,
      wikibaseItem: profile.wikibaseItem,
      pageUrl: profile.pageUrl,
      defAt: new Date(),
    },
  });
}
