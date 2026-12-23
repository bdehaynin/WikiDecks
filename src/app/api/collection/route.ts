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
 *   duplicatesOnly=1     cards owned in two copies or more
 *   shinyOnly=1          shiny copies only
 *   tags=<text>          player-tag filter, repeatable: a copy matches when it
 *                        carries any of them (OR). Exact, case-sensitive; the
 *                        UI sends values verbatim from the `userTags` list.
 *                        With 2+ tags, copies carrying more of them come first.
 *   tag=<text>           legacy single tag, merged into `tags`
 *   untagged=1           copies with no tag (ORed with `tags`)
 *   category=<text>      exact collection match on the card's VTE set
 *                        (`primaryCategory`; the UI sends values verbatim
 *                        from the `userCollections` list)
 *   categoryText=<text>  any collection whose name contains the text
 *   q=<text>             matches display title, wiki title, snippet or the
 *                        card's collection name
 *   limit=<n>            capped at 500
 *   offset=<n>           skip the first N matches of the same filter (paging)
 */

import { isTopicalCategory } from '@/lib/categories/popular';
import { rankByTagMatches } from '@/lib/collection-tag-rank';
import { collectionLocks, collectionStats } from '@/lib/server/collection-tools';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { tagCasings } from '@/lib/server/tag-casings';
import { uniqueTags } from '@/lib/tags';
import { prisma } from '@/lib/prisma';
import { Prisma } from '@/generated/prisma/client';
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
import { cardSearch } from '@/lib/search-text';
import { plainMatches } from '@/lib/server/plain-search';

export const runtime = 'nodejs';
/** The result depends on who is signed in, so it must not be cached. */
export const dynamic = 'force-dynamic';

const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 50;
/** Most tags one filter can name. */
const MAX_FILTER_TAGS = 50;
/** The most duplicated cards the Duplicates filter lists: Postgres caps a query's values. */
const MAX_DUPLICATE_CARDS = 10_000;
/**
 * A multi-tag filter ranks copies by how many of the chosen tags they carry,
 * which the database order cannot express. Up to this many matches are ranked
 * in memory; beyond it the usual sort applies.
 */
const MAX_TAG_RANKED = 3000;

/**
 * The lock that matters most on a copy. A favorite can still be fielded, so an
 * auction or a battle is named first; a favorite can't be traded, so it is
 * named before a pending trade.
 */
function copyLockReason(
  copy: { isFavorite: boolean; inAuction: boolean },
  lock: string | null,
): string | null {
  if (copy.inAuction) return 'Auction';
  if (lock && lock !== 'Pending trade') return lock;
  return copy.isFavorite ? 'Favorite' : lock;
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const search = cardSearch(searchParams.get('q'));
  const favoritesOnly = searchParams.get('favoritesOnly') === '1';
  const tags = [
    ...new Set(
      [...searchParams.getAll('tags'), searchParams.get('tag') ?? '']
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  ].slice(0, MAX_FILTER_TAGS);
  const untagged = searchParams.get('untagged') === '1';
  const category = searchParams.get('category')?.trim() ?? '';
  const categoryText = searchParams.get('categoryText')?.trim() ?? '';
  const requestedSort = searchParams.get('sort');
  const sort =
    requestedSort === 'name' ||
    requestedSort === 'rarity' ||
    requestedSort === 'favorites' ||
    requestedSort === 'date-added'
      ? requestedSort
      : 'rarity';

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
  const offset = Number.isFinite(offsetParam) ? Math.min(Math.max(offsetParam, 0), 1_000_000) : 0;

  const cardFilter: {
    rarity?: { in: RarityTier[] };
    primaryCategory?: string | { contains: string; mode: 'insensitive' };
  } = {};
  if (rarities.length > 0) cardFilter.rarity = { in: rarities };
  if (category) cardFilter.primaryCategory = category;
  else if (categoryText) {
    cardFilter.primaryCategory = { contains: categoryText, mode: 'insensitive' };
  }

  const allCasings = await tagCasings(userId, tags).catch(() => tags);
  // Inclusive-OR tag filter: any chosen tag, or no tag at all for "Untagged".
  const tagMatches = [
    ...(untagged ? [{ tags: { isEmpty: true } }] : []),
    ...(tags.length > 0 ? [{ tags: { hasSome: allCasings } }] : []),
  ];
  const plain =
    limitParam === 0 ? [] : await plainMatches(searchParams.get('q'), { ownedBy: userId });
  const duplicates =
    limitParam !== 0 && searchParams.get('duplicatesOnly') === '1'
      ? await prisma.$queryRaw<Array<{ cardId: string }>>(Prisma.sql`
          SELECT "cardId" FROM "user_cards" WHERE "userId" = ${userId}
          GROUP BY "cardId" HAVING COUNT(*) > 1
          ORDER BY COUNT(*) DESC LIMIT ${MAX_DUPLICATE_CARDS}
        `)
      : null;
  const where = {
    userId,
    ...(duplicates ? { cardId: { in: duplicates.map((row) => row.cardId) } } : {}),
    ...(favoritesOnly ? { isFavorite: true } : {}),
    ...(searchParams.get('shinyOnly') === '1' ? { isShiny: true } : {}),
    ...(tagMatches.length === 1
      ? tagMatches[0]
      : tagMatches.length > 1
        ? { AND: [{ OR: tagMatches }] }
        : {}),
    ...(Object.keys(cardFilter).length > 0 ? { card: cardFilter } : {}),
    ...(search
      ? {
          OR: [
            { card: { displayTitle: { contains: search, mode: 'insensitive' as const } } },
            { card: { wikiTitle: { contains: search, mode: 'insensitive' as const } } },
            { card: { snippet: { contains: search, mode: 'insensitive' as const } } },
            { card: { primaryCategory: { contains: search, mode: 'insensitive' as const } } },
            ...(plain.length ? [{ cardId: { in: plain } }] : []),
          ],
        }
      : {}),
  };

  try {
    /*
     * `coins`, `username` and the *total* collection size all come from one
     * `_count` aggregate on the user row, which replaces a separate
     * `userCard.count()` round-trip. The page and compact-facets queries are
     * issued sequentially on the pooled connection; a filtered count is
     * added only when the caller asks for a narrowed result set.
     */
    const owner = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        coins: true,
        username: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
        showcaseCards: true,
        _count: { select: { collection: true } },
      },
    });

    // The session outlived the account (deleted while a cookie was still held).
    if (!owner) {
      return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
    }

    const account = {
      totalCount: owner._count.collection,
      coins: owner.coins,
      username: owner.username,
      // Subscription state rides along so the header can badge PRO members
      // without a second round-trip. Tier alone is not authorization: every
      // gated route re-reads the row and checks expiry itself.
      subscriptionTier: owner.subscriptionTier,
      isPro: isProTier(owner.subscriptionTier, owner.subscriptionExpiresAt),
    };
    // `limit=0`: the header's balance, read on every page. No cards, tags or
    // categories, so it costs the same for a collection of any size.
    if (limitParam === 0) {
      return NextResponse.json({
        cards: [],
        filteredCount: owner._count.collection,
        returnedCount: 0,
        userTags: [],
        userCollections: [],
        userCollectionCounts: {},
        ...account,
      });
    }

    const filteredCount =
      Object.keys(where).length === 1
        ? owner._count.collection
        : await prisma.userCard.count({ where });
    // Several tags: the copies sharing the most chosen tags come first.
    const rankByTags = tags.length > 1 && filteredCount <= MAX_TAG_RANKED;

    const found = await prisma.userCard.findMany({
      where,
      include: { card: { select: CARD_FACE_SELECT } },
      orderBy:
        sort === 'favorites'
          ? [{ isFavorite: 'desc' }, { acquiredAt: 'desc' }, { id: 'desc' }]
          : sort === 'name'
            ? [{ card: { displayTitle: 'asc' } }, { id: 'asc' }]
            : sort === 'rarity'
              ? [
                  { card: { rarity: 'desc' } },
                  { isFavorite: 'desc' },
                  { card: { displayTitle: 'asc' } },
                  { id: 'asc' },
                ]
              : [{ acquiredAt: 'desc' }, { id: 'desc' }],
      ...(rankByTags ? {} : { skip: offset, take: limit }),
    });
    const rows = rankByTags ? rankByTagMatches(found, tags).slice(offset, offset + limit) : found;

    // Return only the distinct facet values needed by the dropdowns. The
    // former query transferred every owned copy and all of its tags to the
    // Function, making each collection page O(copies) in network payload.
    // Keep the unnest/join/dedup work in Postgres and return only unique labels.
    const facets = await prisma.$queryRaw<
      { kind: 'tag' | 'category'; value: string; count: number }[]
    >(Prisma.sql`
      SELECT 'tag'::text AS kind, tag AS value, COUNT(*)::int AS count
      FROM "user_cards" AS uc
      CROSS JOIN LATERAL unnest(uc."tags") AS tag
      WHERE uc."userId" = ${userId}
      GROUP BY tag
      UNION ALL
      SELECT 'category'::text AS kind, c."primaryCategory" AS value, COUNT(*)::int AS count
      FROM "user_cards" AS uc
      JOIN "cards" AS c ON c."id" = uc."cardId"
      WHERE uc."userId" = ${userId}
        AND c."primaryCategory" IS NOT NULL
      GROUP BY c."primaryCategory"
    `);
    const userTags = uniqueTags(
      facets
        .filter((facet) => facet.kind === 'tag')
        .map((facet) => facet.value)
        .sort((a, b) => a.localeCompare(b)),
    );
    const categoryFacets = facets.filter(
      (facet) => facet.kind === 'category' && isTopicalCategory(facet.value),
    );
    const userCollections = categoryFacets
      .map((facet) => facet.value)
      .sort((a, b) => a.localeCompare(b));

    const counts = rows.length
      ? await prisma.$queryRaw<Array<{ cardId: string; count: number }>>(Prisma.sql`
      SELECT "cardId", COUNT(*)::int AS count FROM user_cards WHERE "userId" = ${userId}
      AND "cardId" IN (${Prisma.join([...new Set(rows.map((r) => r.cardId))])}) GROUP BY "cardId"
    `)
      : [];
    const locks = await collectionLocks(
      prisma,
      rows.map((r) => r.id),
    );
    const stats = searchParams.get('stats') === '1' ? await collectionStats(userId) : undefined;
    return NextResponse.json({
      ...(stats ? { stats } : {}),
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
          ownedCopyCount: counts.find((c) => c.cardId === card.id)?.count ?? 1,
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
          firstPulledByUsername: card.firstPulledBy?.username ?? null,
          firstPulledAt: card.firstPulledAt?.toISOString() ?? null,
          isFavorite: row.isFavorite,
          // Escrow lock: the sell modal hides copies already on the block.
          inAuction: row.inAuction,
          inShowcase: owner.showcaseCards?.includes(row.id) ?? false,
          lockReason: copyLockReason(
            row,
            locks.find((lock) => lock.userCardId === row.id)?.reason ?? null,
          ),
          // Pull treatment of this copy (rolled at open time).
          variant: { isFullArt: false, isShiny: row.isShiny },
          editionMonth: row.editionMonth,
          tags: row.tags,
          acquiredAt: row.acquiredAt.toISOString(),
        };
      }),
      filteredCount,
      returnedCount: rows.length,
      userTags,
      userCollections,
      userCollectionCounts: Object.fromEntries(
        categoryFacets.map((facet) => [facet.value, facet.count]),
      ),
      ...account,
    });
  } catch (error) {
    console.error('[collection] query failed:', error);
    return NextResponse.json({ error: 'Could not read your collection.' }, { status: 500 });
  }
}
