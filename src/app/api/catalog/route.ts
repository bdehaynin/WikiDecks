/**
 * app/api/catalog/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/catalog` - the global encyclopedia: every discoverable card.
 *
 * Public (no session): the catalogue is the game's shop window. Filters
 * mirror the collection semantics - rarity exact-match, `q` across title,
 * wiki title and snippet, or the best matches first with `sort=best` - with per-rarity counts so the UI can render the
 * ladder at a glance.
 */

import { withDeadline } from '@/lib/with-deadline';
import { wikipediaArticleUrl } from '@/lib/card-details';
import { NextResponse } from 'next/server';
import { unstable_cache } from 'next/cache';
import { Prisma } from '@/generated/prisma/client';
import { getCurrentUserId } from '@/lib/auth/session';
import { CARD_FACE_SELECT } from '@/lib/server/card-face-select';
import { countUnplayableWishes, linkWishlistCards } from '@/lib/server/wishlist-links';
import { cardSummary } from '@/lib/card-summary';

import { prisma } from '@/lib/prisma';
import { catalogueRarityCounts } from '@/lib/server/catalogue-counts';
import { SEARCH_COUNT_CAP, MAX_CATALOGUE_OFFSET } from '@/lib/catalogue-search';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { searchWikipediaTitles, type WikipediaSuggestion } from '@/lib/wikipedia';
import {
  computePower,
  RARITY_LABELS,
  RARITY_SLUGS,
  RARITY_TIERS,
  type RarityTier,
} from '@/lib/scoring';
import { cardSearch, searchesInside, typedText } from '@/lib/search-text';
import { titleStartsWith, titleStartsWithSql, withinTime } from '@/lib/server/catalogue-search';
import { rankedSearch } from '@/lib/server/catalogue-ranked-search';
import { plainMatches } from '@/lib/server/plain-search';
import { inFoundOrder, searchWithin } from '@/lib/server/scoped-search';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 60;
const MAX_LIMIT = 100;

// Six counter rows, not a count of every card (see catalogue-counts.ts).
const catalogueCounts = unstable_cache(
  async () =>
    Object.entries(await catalogueRarityCounts()).map(([rarity, count]) => ({
      rarity: rarity as RarityTier,
      count,
    })),
  ['catalogue-rarity-counts-v2'],
  { revalidate: 60, tags: ['catalogue'] },
);

const SORT_ORDERS: Record<string, Prisma.CardOrderByWithRelationInput[]> = {
  rarity: [{ rarity: 'desc' }, { displayTitle: 'asc' }, { id: 'asc' }],
  'name-asc': [{ displayTitle: 'asc' }, { id: 'asc' }],
  'name-desc': [{ displayTitle: 'desc' }, { id: 'asc' }],
  'atk-desc': [{ atk: 'desc' }, { id: 'asc' }],
  'atk-asc': [{ atk: 'asc' }, { id: 'asc' }],
  'def-desc': [{ def: 'desc' }, { id: 'asc' }],
  'def-asc': [{ def: 'asc' }, { id: 'asc' }],
};

type RarityBucket = { rarity: RarityTier; count: number };

/**
 * Per-rarity totals for the filter. A wishlist is small enough to count
 * exactly; rarity alone reads the counters; a text search stops counting at
 * SEARCH_COUNT_CAP, and gives up (null) when that takes too long.
 */
async function countMatches(
  where: Prisma.CardWhereInput,
  filter: {
    search: string;
    /** Cards whose title starts with the search, for one too short to look inside texts. */
    titleStart: Prisma.Sql;
    plain: string[];
    wishlistOnly: boolean;
    rarities: RarityTier[];
  },
): Promise<{ counts: RarityBucket[]; capped: boolean } | null> {
  if (filter.wishlistOnly) {
    const buckets = await prisma.card.groupBy({ by: ['rarity'], where, _count: { rarity: true } });
    return {
      counts: buckets.map((bucket) => ({
        rarity: bucket.rarity as RarityTier,
        count: typeof bucket._count === 'object' ? (bucket._count.rarity ?? 0) : 0,
      })),
      capped: false,
    };
  }
  if (!filter.search) {
    const all = await catalogueCounts();
    return {
      counts: filter.rarities.length
        ? all.filter((bucket) => filter.rarities.includes(bucket.rarity))
        : all,
      capped: false,
    };
  }
  // Prisma puts every limited read in id order, and then a common word is looked for card by card
  // instead of in the text indexes. The order does not matter for a count.
  const inside = Prisma.sql`ILIKE ${`%${filter.search}%`}`;
  const matching = searchesInside(filter.search)
    ? Prisma.sql`"displayTitle" ${inside} OR "wikiTitle" ${inside} OR snippet ${inside}`
    : filter.titleStart;
  const sample = await withinTime(() =>
    prisma.$queryRaw<Array<{ rarity: string }>>(Prisma.sql`
      SELECT rarity::text AS rarity FROM cards
      WHERE (${matching}
        ${filter.plain.length ? Prisma.sql`OR id IN (${Prisma.join(filter.plain)})` : Prisma.empty})
        ${
          filter.rarities.length
            ? // Compared as the enum: a cast to text would skip the rarity index.
              Prisma.sql`AND rarity IN (${Prisma.join(filter.rarities.map((tier) => Prisma.sql`${tier}::"Rarity"`))})`
            : Prisma.empty
        }
      LIMIT ${SEARCH_COUNT_CAP + 1}
    `),
  );
  if (!sample) return null;
  const capped = sample.length > SEARCH_COUNT_CAP;
  const byRarity = new Map<RarityTier, number>();
  for (const row of capped ? sample.slice(0, SEARCH_COUNT_CAP) : sample) {
    const rarity = row.rarity as RarityTier;
    byRarity.set(rarity, (byRarity.get(rarity) ?? 0) + 1);
  }
  return {
    counts: [...byRarity].map(([rarity, count]) => ({ rarity, count })),
    capped,
  };
}

/** Longest the found cards wait for Wikipedia's titles, which can take over 3 s. */
const SUGGESTIONS_WAIT_MS = 600;
/** With no card at all, those titles are the answer. */
const ONLY_SUGGESTIONS_WAIT_MS = 2_500;

/** Above this many cards of the chosen rarities, walking the sorted index is the faster way. */
const MAX_SORTED_IN_MEMORY = 150_000;

/**
 * One page of chosen rarities by attack or defense. Read in index order, the strongest commons
 * come before the first weak Legendary: 1.8 million cards skipped. `+ 0` keeps Postgres off that
 * index, so it reads the few cards of those rarities and sorts them.
 */
async function rarePage(
  rarities: RarityTier[],
  sort: string,
  offset: number,
  limit: number,
): Promise<string[] | null> {
  const [stat, direction] = sort.split('-');
  if (!rarities.length || (stat !== 'atk' && stat !== 'def')) return null;
  // The strongest cards are the rarest: read from the top, the index meets them at once.
  if (direction === 'desc' && (rarities.includes('LEGENDARY') || rarities.includes('ULTRA_RARE')))
    return null;
  const size = (await catalogueCounts())
    .filter((bucket) => rarities.includes(bucket.rarity))
    .reduce((sum, bucket) => sum + bucket.count, 0);
  if (size > MAX_SORTED_IN_MEMORY) return null;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM cards
    WHERE rarity IN (${Prisma.join(rarities.map((rarity) => Prisma.sql`${rarity}::"Rarity"`))})
    ORDER BY ${stat === 'atk' ? Prisma.sql`atk + 0` : Prisma.sql`def + 0`}
      ${direction === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`}, id
    LIMIT ${limit} OFFSET ${offset}
  `);
  return rows.map((row) => row.id);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const search = cardSearch(searchParams.get('q')).slice(0, 200);
  const typed = typedText(searchParams.get('q')).slice(0, 200);
  // Punctuation alone ("!!!") gives the indexes nothing: only the exact title.
  const written = /[\p{L}\p{N}]/u.test(typed);
  const titleStart = written
    ? titleStartsWith(typed)
    : [{ displayTitle: typed }, { wikiTitle: typed }];
  const titleStartSql = written
    ? titleStartsWithSql(typed)
    : Prisma.sql`"displayTitle" = ${typed} OR "wikiTitle" = ${typed}`;
  const rarities = [
    ...new Set(
      [...(searchParams.get('rarities')?.split(',') ?? []), searchParams.get('rarity') ?? '']
        .map((value) => value.trim())
        .filter((value): value is RarityTier =>
          (RARITY_TIERS as readonly string[]).includes(value),
        ),
    ),
  ];
  const wishlistOnly = searchParams.get('wishlistOnly') === '1';
  const sort = searchParams.get('sort') ?? '';
  const orderBy = (Object.hasOwn(SORT_ORDERS, sort) && SORT_ORDERS[sort]) || SORT_ORDERS.rarity;
  const userId = wishlistOnly ? await getCurrentUserId() : null;
  if (wishlistOnly && !userId)
    return NextResponse.json({ error: 'Sign in to view your wishlist.' }, { status: 401 });
  const limitParam = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Math.max(Number.isFinite(limitParam) ? limitParam : DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  );
  // Paging cursor for 200+ catalogues: `offset` skips the first N matches
  // of the *same* filter (callers reset it whenever `q`/`rarity` change).
  const offsetParam = Number.parseInt(searchParams.get('offset') ?? '', 10);
  const offset = Number.isFinite(offsetParam) ? Math.max(offsetParam, 0) : 0;

  try {
    // Wishes added by title before the article was a card join on cardId
    // only once linked; link first so the filter shows every playable wish.
    let wishlistUnplayable = 0;
    if (wishlistOnly && userId) {
      try {
        await linkWishlistCards({ userId });
        wishlistUnplayable = await countUnplayableWishes(userId);
      } catch (error) {
        console.warn('[catalog] wishlist linking failed:', error);
      }
    }
    // The cards that answer the search, best first. With none, the descriptions are searched below.
    const ranked =
      search && sort === 'best' && !wishlistOnly
        ? await rankedSearch(typed, rarities, null)
        : { articles: [], capped: false };
    const isRanked = ranked.articles.length > 0;
    const wished = wishlistOnly && userId ? await searchWithin(typed, { wishedBy: userId }) : null;
    const plain = isRanked || wished ? [] : await plainMatches(searchParams.get('q'));
    const where: Prisma.CardWhereInput = {
      ...(rarities.length ? { rarity: { in: rarities } } : {}),
      ...(wishlistOnly && userId ? { profileWantedBy: { some: { userId } } } : {}),
      ...(wished ? { wikiTitle: { in: wished } } : {}),
      ...(search && !wished
        ? {
            OR: !searchesInside(search)
              ? [...titleStart, ...(plain.length ? [{ id: { in: plain } }] : [])]
              : [
                  { displayTitle: { contains: search, mode: 'insensitive' as const } },
                  { wikiTitle: { contains: search, mode: 'insensitive' as const } },
                  { snippet: { contains: search, mode: 'insensitive' as const } },
                  ...(plain.length ? [{ id: { in: plain } }] : []),
                ],
          }
        : {}),
    };

    const readPage = async () => {
      if (isRanked) {
        const page = ranked.articles.slice(offset, offset + limit).map((card) => card.wikiTitle);
        const cards = await prisma.card.findMany({
          where: { wikiTitle: { in: page } },
          select: CARD_FACE_SELECT,
        });
        return inFoundOrder(cards, page, (card) => card.wikiTitle);
      }
      if (wished && sort === 'best') {
        const matching = await prisma.card.findMany({
          where,
          select: { id: true, wikiTitle: true },
        });
        const page = inFoundOrder(matching, wished, (card) => card.wikiTitle)
          .slice(offset, offset + limit)
          .map((card) => card.wikiTitle);
        const cards = await prisma.card.findMany({
          where: { wikiTitle: { in: page } },
          select: CARD_FACE_SELECT,
        });
        return inFoundOrder(cards, page, (card) => card.wikiTitle);
      }
      const ids =
        search || wishlistOnly || !Object.hasOwn(SORT_ORDERS, sort)
          ? null
          : await rarePage(rarities, sort, offset, limit);
      if (ids) {
        const cards = await prisma.card.findMany({
          where: { id: { in: ids } },
          select: CARD_FACE_SELECT,
        });
        const place = new Map(ids.map((id, index) => [id, index]));
        return cards.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
      }
      const page = (filter: Prisma.CardWhereInput) =>
        prisma.card.findMany({
          where: filter,
          orderBy,
          skip: offset,
          take: limit,
          select: CARD_FACE_SELECT,
        });
      if (wishlistOnly || !search) return page(where);
      return (
        (await withinTime(() => page(where))) ??
        (await withinTime(() => page(where), 'inOrder')) ??
        page({ ...where, OR: titleStart })
      );
    };
    const [rows, tally] = await Promise.all([
      offset > MAX_CATALOGUE_OFFSET ? [] : readPage(),
      isRanked
        ? {
            counts: RARITY_TIERS.map((rarity) => ({
              rarity,
              count: ranked.articles.filter((card) => card.rarity === rarity).length,
            })),
            capped: ranked.capped,
          }
        : countMatches(where, { search, titleStart: titleStartSql, plain, wishlistOnly, rarities }),
    ]);
    // Not counted in time: the cards read so far, and more when the page is full.
    const { counts, capped } = tally ?? {
      counts: RARITY_TIERS.map((rarity) => ({
        rarity,
        count: rows.filter((row) => row.rarity === rarity).length,
      })),
      capped: rows.length === limit,
    };

    // Discovery: when the local catalogue runs thin on a real query,
    // offer live Wikipedia titles the player can mint on demand. Never
    // fails the catalogue - suggestions are a bonus, not the payload.
    let suggestions: WikipediaSuggestion[] = [];
    const suggest = !wishlistOnly && searchParams.get('suggest') !== '0';
    if (suggest && search.trim().length >= 2 && offset === 0 && rows.length < 5) {
      try {
        const known = new Set(rows.map((row) => row.wikiTitle.toLowerCase()));
        const live = await withDeadline(
          searchWikipediaTitles(typed, 5),
          rows.length ? SUGGESTIONS_WAIT_MS : ONLY_SUGGESTIONS_WAIT_MS,
          [],
        );
        suggestions = live.filter((hit) => !known.has(hit.title.toLowerCase())).slice(0, 5);
      } catch (error) {
        console.warn('[catalog] live suggestions failed:', error);
      }
    }

    const countByRarity = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 0])) as Record<
      RarityTier,
      number
    >;
    for (const bucket of counts) {
      countByRarity[bucket.rarity as RarityTier] = bucket.count;
    }
    const total = tally
      ? Object.values(countByRarity).reduce((sum, count) => sum + count, 0)
      : offset + rows.length;

    return NextResponse.json(
      {
        cards: rows.map((card) => {
          const art = resolveCardImage({
            wikiTitle: card.wikiTitle,
            customImageUrl: card.customImageUrl,
            imageUrl: card.imageUrl,
          });
          return {
            id: card.id,
            wikiTitle: card.wikiTitle,
            displayTitle: card.displayTitle,
            snippet: cardSummary(card.snippet),
            imageUrl: art.url,
            pageUrl: card.pageUrl ?? wikipediaArticleUrl(card.wikiTitle),
            rarity: card.rarity,
            rarityLabel: RARITY_LABELS[card.rarity],
            raritySlug: RARITY_SLUGS[card.rarity],
            atk: card.atk,
            def: card.def,
            qScore: card.qScore,
            power: computePower(card.atk, card.def, card.rarity),
            pageviews: card.pageviews,
            categories: card.categories,
            isSensitive: card.isSensitive,
          };
        }),
        totalCount: total,
        totalCountCapped: capped,
        returnedCount: rows.length,
        countByRarity,
        catalogueCount: total,
        suggestions,
        ...(wishlistOnly ? { wishlistUnplayable } : {}),
      },
      {
        headers: {
          'Cache-Control': wishlistOnly
            ? 'private, no-store'
            : 'public, max-age=0, must-revalidate',
        },
      },
    );
  } catch (error) {
    console.error('[catalog] failed:', error);
    return NextResponse.json({ error: 'Could not load the catalogue.' }, { status: 500 });
  }
}
