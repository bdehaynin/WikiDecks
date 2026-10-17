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
import { cardSummary } from '@/lib/card-summary';

import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { searchWikipediaTitles, type WikipediaSuggestion } from '@/lib/wikipedia';
import {
  computePower,
  RARITY_LABELS,
  RARITY_SLUGS,
  RARITY_TIERS,
  type RarityTier,
} from '@/lib/scoring';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 60;
const MAX_LIMIT = 100;

const catalogueCounts = unstable_cache(
  async () => {
    const counts = await prisma.card.groupBy({ by: ['rarity'], _count: { rarity: true } });
    return counts.map((bucket) => ({
      rarity: bucket.rarity,
      count: typeof bucket._count === 'object' ? (bucket._count.rarity ?? 0) : 0,
    }));
  },
  ['catalogue-rarity-counts-v1'],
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

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const search = (searchParams.get('q')?.trim() ?? '').slice(0, 200);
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
  const orderBy = SORT_ORDERS[searchParams.get('sort') ?? ''] ?? SORT_ORDERS.rarity;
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
    const where: Prisma.CardWhereInput = {
      ...(rarities.length ? { rarity: { in: rarities } } : {}),
      ...(wishlistOnly && userId ? { profileWantedBy: { some: { userId } } } : {}),
      ...(search
        ? {
            OR: [
              { displayTitle: { contains: search, mode: 'insensitive' as const } },
              { wikiTitle: { contains: search, mode: 'insensitive' as const } },
              { snippet: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [rows, total, counts] = await Promise.all([
      prisma.card.findMany({
        where,
        orderBy,
        skip: offset,
        take: limit,
        select: CARD_FACE_SELECT,
      }),
      prisma.card.count({ where }),
      search || wishlistOnly || rarities.length
        ? prisma.card.groupBy({ by: ['rarity'], where, _count: { rarity: true } }).then((buckets) =>
            buckets.map((bucket) => ({
              rarity: bucket.rarity,
              count: typeof bucket._count === 'object' ? (bucket._count.rarity ?? 0) : 0,
            })),
          )
        : catalogueCounts(),
    ]);

    // Discovery: when the local catalogue runs thin on a real query,
    // offer live Wikipedia titles the player can mint on demand. Never
    // fails the catalogue - suggestions are a bonus, not the payload.
    let suggestions: WikipediaSuggestion[] = [];
    if (!wishlistOnly && search.trim().length >= 2 && offset === 0 && rows.length < 5) {
      try {
        const known = new Set(rows.map((row) => row.wikiTitle.toLowerCase()));
        const live = await searchWikipediaTitles(search, 5);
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
        returnedCount: rows.length,
        countByRarity,
        catalogueCount: Object.values(countByRarity).reduce((sum, count) => sum + count, 0),
        suggestions,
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
