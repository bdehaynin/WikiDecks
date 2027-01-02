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
 *   piles=1              limit and offset count piles (a card and its treatment),
 *                        each with all its copies, and `pileTotal` says how many
 *   friendsWant=1        only cards on a friend's wishlist
 *   facets=0             leave out the player's tags and sets (later pages)
 */

import { wikipediaArticleUrl } from '@/lib/card-details';
import { pileWindow } from '@/lib/collection-groups';
import { rankByTagMatches } from '@/lib/collection-tag-rank';
import { collectionLocks, collectionStats } from '@/lib/server/collection-tools';
import { canViewProfile } from '@/lib/server/profile-access';
import { collectionFacets, NO_FACETS } from '@/lib/server/collection-facets';
import { cardsFriendsWant, friendsWantCount, wishedAmong } from '@/lib/server/friends-want';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { tagCasings } from '@/lib/server/tag-casings';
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
import { inFoundOrder, searchWithin } from '@/lib/server/scoped-search';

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
    requestedSort === 'best' ||
    requestedSort === 'attack' ||
    requestedSort === 'defense' ||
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
    profileWantedBy?: { some: { userId: string } };
    owners?: { none: { userId: string } };
  } = {};
  if (rarities.length > 0) cardFilter.rarity = { in: rarities };
  if (category) cardFilter.primaryCategory = category;
  else if (categoryText) {
    cardFilter.primaryCategory = { contains: categoryText, mode: 'insensitive' };
  }

  // Only the cards another player wishes for, when their profile may be seen.
  const wishedBy = searchParams.get('wishedBy')?.trim() ?? '';
  const wishesSeen = wishedBy === '' || (await canViewProfile(wishedBy, userId));
  if (wishedBy) {
    cardFilter.profileWantedBy = { some: { userId: wishedBy } };
    // A wish stays listed once its card is in hand.
    cardFilter.owners = { none: { userId: wishedBy } };
  }
  // A trade being built: which of the cards the other player wishes for.
  const tradeWith = searchParams.get('tradeWith')?.trim() ?? '';
  const marksSeen = tradeWith !== '' && (await canViewProfile(tradeWith, userId));
  const wanted =
    limitParam !== 0 && searchParams.get('friendsWant') === '1'
      ? await cardsFriendsWant(userId)
      : null;

  const allCasings = await tagCasings(userId, tags).catch(() => tags);
  // Inclusive-OR tag filter: any chosen tag, or no tag at all for "Untagged".
  const tagMatches = [
    ...(untagged ? [{ tags: { isEmpty: true } }] : []),
    ...(tags.length > 0 ? [{ tags: { hasSome: allCasings } }] : []),
  ];
  const answers =
    limitParam === 0 ? null : await searchWithin(searchParams.get('q'), { ownedBy: userId });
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
    ...(tagMatches.length === 1 ? tagMatches[0] : tagMatches.length > 1 ? { OR: tagMatches } : {}),
    ...(Object.keys(cardFilter).length > 0 ? { card: cardFilter } : {}),
    ...(answers || wanted
      ? { AND: [answers, wanted].flatMap((ids) => (ids ? [{ cardId: { in: ids } }] : [])) }
      : {}),
    ...(wishesSeen ? {} : { id: { in: [] } }),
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
        proPackCredits: true,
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
      proPackCredits: owner.proPackCredits,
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

    const order = {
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
              : sort === 'attack'
                ? [{ card: { atk: 'desc' } }, { card: { def: 'desc' } }, { id: 'asc' }]
                : sort === 'defense'
                  ? [{ card: { def: 'desc' } }, { card: { atk: 'desc' } }, { id: 'asc' }]
                  : [{ acquiredAt: 'desc' }, { id: 'desc' }],
    } satisfies Prisma.UserCardFindManyArgs;
    const face = { include: { card: { select: CARD_FACE_SELECT } } };

    const byMatch = sort === 'best' ? answers : null;
    let window: (Pick<ReturnType<typeof pileWindow>, 'ids'> & { pileTotal?: number }) | null = null;
    if (searchParams.get('piles') === '1' || byMatch) {
      const copies = await prisma.userCard.findMany({
        where,
        select: { id: true, cardId: true, isShiny: true, tags: rankByTags },
        ...order,
      });
      const matched = byMatch ? inFoundOrder(copies, byMatch, (copy) => copy.cardId) : copies;
      const ordered = rankByTags ? rankByTagMatches(matched, tags) : matched;
      window =
        searchParams.get('piles') === '1'
          ? pileWindow(ordered, offset, limit)
          : { ids: ordered.slice(offset, offset + limit).map((copy) => copy.id) };
    }
    const found = window
      ? await prisma.userCard.findMany({ where: { userId, id: { in: window.ids } }, ...face })
      : await prisma.userCard.findMany({
          where,
          ...face,
          ...order,
          ...(rankByTags ? {} : { skip: offset, take: limit }),
        });
    const place = window && new Map(window.ids.map((id, index) => [id, index]));
    const rows = place
      ? found.sort((a, b) => place.get(a.id)! - place.get(b.id)!)
      : rankByTags
        ? rankByTagMatches(found, tags).slice(offset, offset + limit)
        : found;

    // The filter menus' content: large for a big collection, so callers that
    // only want more cards leave it out.
    const [facets, friendsWant] =
      searchParams.get('facets') === '0'
        ? [NO_FACETS, undefined]
        : await Promise.all([collectionFacets(userId), friendsWantCount(userId)]);

    const piles = rows.length
      ? await prisma.$queryRaw<
          Array<{ cardId: string; isShiny: boolean; count: number; protected: number }>
        >(Prisma.sql`
          SELECT "cardId", "isShiny", COUNT(*)::int AS count,
            COUNT(*) FILTER (WHERE "isFavorite" OR "inAuction")::int AS protected
          FROM user_cards WHERE "userId" = ${userId}
            AND "cardId" IN (${Prisma.join([...new Set(rows.map((r) => r.cardId))])})
          GROUP BY "cardId", "isShiny"
        `)
      : [];
    const ownedOf = new Map<string, number>();
    for (const pile of piles)
      ownedOf.set(pile.cardId, (ownedOf.get(pile.cardId) ?? 0) + pile.count);
    const pileOf = new Map(piles.map((pile) => [`${pile.cardId}:${pile.isShiny}`, pile]));
    const locks = await collectionLocks(
      prisma,
      rows.map((r) => r.id),
    );
    const wantedIds = marksSeen
      ? await wishedAmong(
          tradeWith,
          rows.map((row) => row.cardId),
        )
      : undefined;
    const stats = searchParams.get('stats') === '1' ? await collectionStats(userId) : undefined;
    return NextResponse.json({
      ...(stats ? { stats } : {}),
      ...(wantedIds ? { wantedIds } : {}),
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
          ownedCopyCount: ownedOf.get(card.id) ?? 1,
          pileCount: pileOf.get(`${card.id}:${row.isShiny}`)?.count ?? 1,
          pileProtected: pileOf.get(`${card.id}:${row.isShiny}`)?.protected ?? 0,
          wikiTitle: card.wikiTitle,
          displayTitle: card.displayTitle,
          snippet: card.snippet,
          imageUrl: art.url,
          pageUrl: card.pageUrl ?? wikipediaArticleUrl(card.wikiTitle),
          rarity: card.rarity,
          rarityLabel: RARITY_LABELS[card.rarity],
          raritySlug: RARITY_SLUGS[card.rarity],
          atk: card.atk,
          def: card.def,
          power: computePower(card.atk, card.def, card.rarity),
          pageviews: card.pageviews,
          categories: card.categories,
          isSensitive: card.isSensitive,
          firstPulledByUserId: card.firstPulledBy?.id ?? null,
          firstPulledByUsername:
            card.firstPulledBy?.username ?? card.firstPulledByDeletedName ?? null,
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
      ...(window?.pileTotal === undefined ? {} : { pileTotal: window.pileTotal }),
      returnedCount: rows.length,
      ...facets,
      ...(friendsWant === undefined ? {} : { friendsWant }),
      ...account,
    });
  } catch (error) {
    console.error('[collection] query failed:', error);
    return NextResponse.json({ error: 'Could not read your collection.' }, { status: 500 });
  }
}
