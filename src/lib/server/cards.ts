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
import { CARD_FACE_SELECT } from './card-face-select';
import { getCardProfiles, type CardProfile } from '@/lib/wikipedia';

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
  pageviews: number;
  categories: string[];
  pageUrl: string | null;
  isFavorite: boolean;
  acquiredAt: Date | null;
  isSensitive?: boolean;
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
    // Recomputed rather than read from a stored column, so power stays
    // consistent with `computeCardStats` if the rarity weights are re-tuned.
    power: computePower(row.atk, row.def, row.rarity),
    pageviews: row.pageviews,
    categories: row.categories,
    pageUrl: row.pageUrl ?? `https://en.wikipedia.org/wiki/${row.wikiTitle.replace(/ /g, '_')}`,
    isFavorite: row.isFavorite,
    isSensitive: row.isSensitive,
    acquiredAt: row.acquiredAt?.toISOString() ?? null,
    degraded: [],
  };
}

// ---------------------------------------------------------------------------
// Database availability
// ---------------------------------------------------------------------------

let dbAvailability: { checkedAt: number; available: boolean } | null = null;

/**
 * Probe the database once and remember the answer for a minute.
 *
 * A failing `prisma` call takes as long as the TCP connect timeout, so this
 * must not run on every request.
 */
async function isDatabaseAvailable(): Promise<boolean> {
  const now = Date.now();
  if (dbAvailability && now - dbAvailability.checkedAt < 60_000) {
    return dbAvailability.available;
  }

  let available = false;
  if (process.env.DATABASE_URL) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      available = true;
    } catch {
      available = false;
    }
  }

  dbAvailability = { checkedAt: now, available };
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

/** Highest-impact cards for the home dashboard. */
export async function getFeaturedCards(limit = 4): Promise<DisplayCard[]> {
  const result = await getCatalogueCards(Math.max(limit * 4, 16));
  return [...result.cards]
    .sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity) || b.power - a.power)
    .slice(0, limit);
}

const MAX_PACK_DRAW_CANDIDATES = 15;

/** A seeded UUID cursor in the same v4 key space as database draw keys. */
export function packDrawCursor(seed: string, rarity: RarityTier): string {
  const random = createRandom(hashSeed(`pack-draw-cursor:${rarity}:${seed}`));
  const bytes = Array.from({ length: 16 }, () => Math.floor(random() * 256));
  bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Small, deterministic candidate window for pack draws.
 *
 * `drawKey` is generated uniformly when a catalogue card is inserted and
 * indexed with rarity. A seeded cursor seeks forward through each rarity's
 * randomized ring, wrapping once, and reads no more than the number of slots
 * the pack can deal from any one tier. This keeps odds independent of the
 * number of cards while preserving walk-down rarity fallback and without-
 * replacement draws. If the database is configured but this query fails
 * (for example, its required migration is missing), fail the draw instead of
 * silently dealing from a truncated or rarity-biased catalogue.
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
    const [common, pc, rare, superRare, ultraRare, legendary] = RARITY_TIERS.map((rarity) =>
      packDrawCursor(options.seed, rarity),
    );
    const rows = await prisma.$queryRaw<
      Array<{
        id: string;
        wikiTitle: string;
        displayTitle: string;
        snippet: string;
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
      WITH rarity_cursors(rarity, cursor) AS (
        SELECT 'COMMON'::"Rarity", ${common}::uuid
        UNION ALL SELECT 'PC'::"Rarity", ${pc}::uuid
        UNION ALL SELECT 'RARE'::"Rarity", ${rare}::uuid
        UNION ALL SELECT 'SUPER_RARE'::"Rarity", ${superRare}::uuid
        UNION ALL SELECT 'ULTRA_RARE'::"Rarity", ${ultraRare}::uuid
        UNION ALL SELECT 'LEGENDARY'::"Rarity", ${legendary}::uuid
      )
      SELECT candidates.id,
             candidates."wikiTitle",
             candidates."displayTitle",
             candidates.snippet,
             candidates."imageUrl",
             candidates."customImageUrl",
             candidates.rarity,
             candidates.atk,
             candidates.def,
             candidates.pageviews,
             candidates.categories,
             candidates."pageUrl",
             candidates."isSensitive"
      FROM rarity_cursors rc
      CROSS JOIN LATERAL (
        SELECT windowed.*
        FROM (
          (
            SELECT c.id, c."wikiTitle", c."displayTitle", c.snippet,
                   c."imageUrl", c."customImageUrl", c.rarity, c.atk, c.def,
                   c.pageviews, c.categories, c."pageUrl", c."isSensitive",
                   c."drawKey", 0 AS ring_part
            FROM cards c
            WHERE c.rarity = rc.rarity AND c."drawKey" >= rc.cursor
            ORDER BY c."drawKey", c.id
            LIMIT ${candidateLimit}
          )
          UNION ALL
          (
            SELECT c.id, c."wikiTitle", c."displayTitle", c.snippet,
                   c."imageUrl", c."customImageUrl", c.rarity, c.atk, c.def,
                   c.pageviews, c.categories, c."pageUrl", c."isSensitive",
                   c."drawKey", 1 AS ring_part
            FROM cards c
            WHERE c.rarity = rc.rarity AND c."drawKey" < rc.cursor
            ORDER BY c."drawKey", c.id
            LIMIT ${candidateLimit}
          )
        ) AS windowed
        ORDER BY windowed.ring_part, windowed."drawKey", windowed.id
        LIMIT ${candidateLimit}
      ) AS candidates
      ORDER BY rc.rarity, candidates.ring_part, candidates."drawKey", candidates.id
    `;
    return {
      cards: rows.map((row) => rowToDisplayCard({ ...row, isFavorite: false, acquiredAt: null })),
      source: 'database',
      totalCount: rows.length,
      notice: null,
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
