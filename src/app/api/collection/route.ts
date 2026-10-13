/**
 * app/api/collection/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/collection` - the signed-in player's inventory.
 *
 * ## Why a route and not just the page
 *
 * The `/collection` page server-renders the same data, but this endpoint is
 * what client components refresh against after an action that changes the
 * collection (buying a pack, favouriting a card). Keeping one query
 * implementation means the page and the API cannot drift apart.
 *
 * Query parameters:
 *   rarity=RARE          exact rarity match
 *   favoritesOnly=1      favourites only
 *   tag=<text>           exact player-tag match (case-sensitive; the UI
 *                        sends values verbatim from the `userTags` list)
 *   category=<text>      exact collection match on the card's VTE set
 *                        (`primaryCategory`; the UI sends values verbatim
 *                        from the `userCollections` list)
 *   q=<text>             matches display title, wiki title, snippet or the
 *                        card's collection name
 *   limit=<n>            capped at 500
 *   offset=<n>           skip the first N matches of the same filter (paging)
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { CARD_FACE_SELECT } from '@/lib/server/card-face-select';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { isProTier } from '@/lib/pro';
import {
  computePower,
  RARITY_LABELS,
  RARITY_SLUGS,
  RARITY_TIERS,
  type RarityTier,
} from '@/lib/scoring';

export const runtime = 'nodejs';
/** The result depends on who is signed in, so it must not be cached. */
export const dynamic = 'force-dynamic';

const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 60;

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const search = searchParams.get('q')?.trim() ?? '';
  const favoritesOnly = searchParams.get('favoritesOnly') === '1';
  const tag = searchParams.get('tag')?.trim() ?? '';
  const category = searchParams.get('category')?.trim() ?? '';

  // Inclusive-OR rarity filter: `rarities=RARE,SUPER_RARE` matches either.
  // The legacy single `rarity=` param still works and merges in.
  const rarityParams = [
    ...(searchParams.get('rarities')?.split(',') ?? []),
    searchParams.get('rarity') ?? '',
  ]
    .map((entry) => entry.trim())
    .filter((entry): entry is RarityTier => (RARITY_TIERS as readonly string[]).includes(entry));
  const rarities = [...new Set(rarityParams)];

  const limitParam = Number.parseInt(searchParams.get('limit') ?? '', 10);
  const limit = Math.min(
    Math.max(Number.isFinite(limitParam) ? limitParam : DEFAULT_LIMIT, 1),
    MAX_LIMIT,
  );
  // Paging cursor for deep binders: `offset` skips the first N copies of
  // the *same* filter (callers reset it whenever filters change).
  const offsetParam = Number.parseInt(searchParams.get('offset') ?? '', 10);
  const offset = Number.isFinite(offsetParam) ? Math.max(offsetParam, 0) : 0;

  const cardFilter: {
    rarity?: { in: RarityTier[] };
    primaryCategory?: string;
  } = {};
  if (rarities.length > 0) cardFilter.rarity = { in: rarities };
  if (category) cardFilter.primaryCategory = category;

  const where = {
    userId,
    ...(favoritesOnly ? { isFavorite: true } : {}),
    ...(tag ? { tags: { has: tag } } : {}),
    ...(Object.keys(cardFilter).length > 0 ? { card: cardFilter } : {}),
    ...(search
      ? {
          OR: [
            { card: { displayTitle: { contains: search, mode: 'insensitive' as const } } },
            { card: { wikiTitle: { contains: search, mode: 'insensitive' as const } } },
            { card: { snippet: { contains: search, mode: 'insensitive' as const } } },
            { card: { primaryCategory: { contains: search, mode: 'insensitive' as const } } },
          ],
        }
      : {}),
  };

  try {
    /*
     * Two sequential queries rather than three parallel ones.
     *
     * `coins`, `username` and the *total* collection size all come from one
     * `_count` aggregate on the user row, which replaces a separate
     * `userCard.count()` round-trip. The two remaining queries are issued
     * sequentially: they are cheap, they run against a pooled connection, and
     * the extra round-trip is negligible next to the page render this feeds.
     */
    const owner = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        coins: true,
        username: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
        _count: { select: { collection: true } },
      },
    });

    // The session outlived the account (deleted while a cookie was still held).
    if (!owner) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }

    const rows = await prisma.userCard.findMany({
      where,
      include: { card: { select: CARD_FACE_SELECT } },
      orderBy: [{ acquiredAt: 'desc' }, { id: 'desc' }],
      skip: offset,
      take: limit,
    });
    const filteredCount =
      Object.keys(where).length === 1
        ? owner._count.collection
        : await prisma.userCard.count({ where });

    // Distinct player tags and collection sets for the filter dropdowns.
    // Bounded: one narrow select over the user's copies, computed in JS, so
    // the dropdowns only ever list values the collection actually holds.
    const tagRows = await prisma.userCard.findMany({
      where: { userId },
      select: { tags: true, card: { select: { primaryCategory: true } } },
    });
    const userTags = [...new Set(tagRows.flatMap((row) => row.tags))].sort((a, b) =>
      a.localeCompare(b),
    );
    const userCollections = [
      ...new Set(
        tagRows
          .map((row) => row.card.primaryCategory)
          .filter((entry): entry is string => entry !== null),
      ),
    ].sort((a, b) => a.localeCompare(b));

    return NextResponse.json({
      cards: rows.map((row) => {
        const card = row.card;
        const art = resolveCardImage({
          wikiTitle: card.wikiTitle,
          customImageUrl: card.customImageUrl,
          imageUrl: card.imageUrl,
        });
        return {
          id: card.id,
          // The collection copy id. The catalogue id above (`card.id`)
          // identifies the article; this identifies the player's owned copy,
          // which is what auction listings reference.
          userCardId: row.id,
          wikiTitle: card.wikiTitle,
          displayTitle: card.displayTitle,
          snippet: card.snippet,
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
          isFavorite: row.isFavorite,
          // Escrow lock: the sell modal hides copies already on the block.
          inAuction: row.inAuction,
          // Pull treatment of this copy (rolled at open time).
          variant: { isFullArt: row.isFullArt, isShiny: row.isShiny },
          tags: row.tags,
          acquiredAt: row.acquiredAt.toISOString(),
        };
      }),
      totalCount: owner._count.collection,
      filteredCount,
      returnedCount: rows.length,
      userTags,
      userCollections,
      coins: owner.coins,
      username: owner.username,
      // Subscription state rides along so the header can badge PRO members
      // without a second round-trip. Tier alone is not authorization: every
      // gated route re-reads the row and checks expiry itself.
      subscriptionTier: owner.subscriptionTier,
      isPro: isProTier(owner.subscriptionTier, owner.subscriptionExpiresAt),
    });
  } catch (error) {
    console.error('[collection] query failed:', error);
    return NextResponse.json({ error: 'Could not read your collection.' }, { status: 500 });
  }
}
