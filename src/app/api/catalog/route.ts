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

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const search = searchParams.get('q')?.trim() ?? '';
  const rarityParam = searchParams.get('rarity');
  const rarity: RarityTier | null = (RARITY_TIERS as readonly string[]).includes(rarityParam ?? '')
    ? (rarityParam as RarityTier)
    : null;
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
    const where = {
      ...(rarity ? { rarity } : {}),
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
        orderBy: [{ rarity: 'desc' }, { pageviews: 'desc' }],
        skip: offset,
        take: limit,
      }),
      prisma.card.count({ where }),
      prisma.card.groupBy({ by: ['rarity'], _count: { rarity: true } }),
    ]);

    // Discovery: when the local catalogue runs thin on a real query,
    // offer live Wikipedia titles the player can mint on demand. Never
    // fails the catalogue - suggestions are a bonus, not the payload.
    let suggestions: WikipediaSuggestion[] = [];
    if (search.trim().length >= 2 && offset === 0 && rows.length < 5) {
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
      countByRarity[bucket.rarity as RarityTier] = bucket._count.rarity;
    }

    return NextResponse.json({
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
          snippet: card.snippet,
          extract: card.extract,
          imageUrl: art.url,
          pageUrl:
            card.pageUrl ?? `https://en.wikipedia.org/wiki/${card.wikiTitle.replace(/ /g, '_')}`,
          rarity: card.rarity,
          rarityLabel: RARITY_LABELS[card.rarity],
          raritySlug: RARITY_SLUGS[card.rarity],
          atk: card.atk,
          def: card.def,
          power: computePower(card.atk, card.def, card.rarity),
          pageviews: card.pageviews,
          categories: card.categories,
          isSensitive: card.isSensitive,
        };
      }),
      totalCount: total,
      returnedCount: rows.length,
      countByRarity,
      suggestions,
    });
  } catch (error) {
    console.error('[catalog] failed:', error);
    return NextResponse.json({ error: 'Could not load the catalogue.' }, { status: 500 });
  }
}
