/**
 * app/api/catalog/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/catalog` - the global encyclopedia: every discoverable card.
 *
 * Public (no session): the catalogue is the game's shop window. Filters
 * mirror the collection semantics - rarity exact-match, `q` across title,
 * wiki title and snippet - with per-rarity counts so the UI can render the
 * ladder at a glance.
 */

import { NextResponse } from 'next/server';
import { unstable_cache } from 'next/cache';
import type { Prisma } from '@/generated/prisma/client';
import { getCurrentUserId } from '@/lib/auth/session';
import { CARD_FACE_SELECT } from '@/lib/server/card-face-select';
import { countUnplayableWishes, linkWishlistCards } from '@/lib/server/wishlist-links';
import { cardSummary } from '@/lib/card-summary';

import { prisma } from '@/lib/prisma';
import { catalogueRarityCounts } from '@/lib/server/catalogue-counts';
import { SEARCH_COUNT_CAP } from '@/lib/catalogue-search';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { searchWikipediaTitles, type WikipediaSuggestion } from '@/lib/wikipedia';
import {
  computePower,
  RARITY_LABELS,
  RARITY_SLUGS,
  RARITY_TIERS,
  type RarityTier,
} from '@/lib/scoring';
import { cardSearch, likeLiteral, searchesInside, typedText } from '@/lib/search-text';
import { plainMatches } from '@/lib/server/plain-search';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 60;
const MAX_LIMIT = 100;
/** Skipping rows costs as much as reading them, so nobody pages past this. */
const MAX_OFFSET = 10_000;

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
 * SEARCH_COUNT_CAP.
 */
async function countMatches(
  where: Prisma.CardWhereInput,
  filter: { search: string; wishlistOnly: boolean; rarities: RarityTier[] },
): Promise<{ counts: RarityBucket[]; capped: boolean }> {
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
  const sample = await prisma.card.findMany({
    where,
    select: { rarity: true },
    take: SEARCH_COUNT_CAP + 1,
  });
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

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const search = cardSearch(searchParams.get('q')).slice(0, 200);
  const typed = typedText(searchParams.get('q')).slice(0, 200);
  // Punctuation alone ("!!!") gives the indexes nothing: only the exact title.
  const titleStart = /[\p{L}\p{N}]/u.test(typed)
    ? { startsWith: likeLiteral(typed), mode: 'insensitive' as const }
    : { equals: typed };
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
    const plain = await plainMatches(
      searchParams.get('q'),
      wishlistOnly && userId ? { wishedBy: userId } : 'catalogue',
    );
    const where: Prisma.CardWhereInput = {
      ...(rarities.length ? { rarity: { in: rarities } } : {}),
      ...(wishlistOnly && userId ? { profileWantedBy: { some: { userId } } } : {}),
      ...(search
        ? {
            OR: !searchesInside(search)
              ? [
                  { displayTitle: titleStart },
                  { wikiTitle: titleStart },
                  ...(plain.length ? [{ id: { in: plain } }] : []),
                ]
              : [
                  { displayTitle: { contains: search, mode: 'insensitive' as const } },
                  { wikiTitle: { contains: search, mode: 'insensitive' as const } },
                  { snippet: { contains: search, mode: 'insensitive' as const } },
                  ...(plain.length ? [{ id: { in: plain } }] : []),
                ],
          }
        : {}),
    };

    const [rows, tally] = await Promise.all([
      offset > MAX_OFFSET
        ? []
        : prisma.card.findMany({
            where,
            orderBy,
            skip: offset,
            take: limit,
            select: CARD_FACE_SELECT,
          }),
      countMatches(where, { search, wishlistOnly, rarities }),
    ]);
    const { counts, capped } = tally;

    // Discovery: when the local catalogue runs thin on a real query,
    // offer live Wikipedia titles the player can mint on demand. Never
    // fails the catalogue - suggestions are a bonus, not the payload.
    let suggestions: WikipediaSuggestion[] = [];
    if (!wishlistOnly && search.trim().length >= 2 && offset === 0 && rows.length < 5) {
      try {
        const known = new Set(rows.map((row) => row.wikiTitle.toLowerCase()));
        const live = await searchWikipediaTitles(typed, 5);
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
    const total = Object.values(countByRarity).reduce((sum, count) => sum + count, 0);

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
            pageUrl:
              card.pageUrl ?? `https://en.wikipedia.org/wiki/${card.wikiTitle.replace(/ /g, '_')}`,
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
