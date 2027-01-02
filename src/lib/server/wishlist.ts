/**
 * lib/server/wishlist.ts
 * ---------------------------------------------------------------------------
 * Public profile wishlists: article-level wants, one row per player per
 * Wikipedia title. Entries can exist before an article is a playable card.
 *
 * This is the shareable source behind the profile Wishlist tab. The
 * client-local wishlist in `lib/card-details.ts` stays a per-device cache
 * (notify prefs live there, never here).
 */

import type { Prisma } from '@/generated/prisma/client';
import { wikipediaArticleUrl } from '@/lib/card-details';
import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { computePower, RARITY_LABELS, RARITY_SLUGS } from '@/lib/scoring';
import { wishesFriendsHave } from './friends-have';
import { inFoundOrder, searchWithin } from './scoped-search';
import { retryOnConflict } from './transaction-errors';

export interface WishlistCardView {
  cardId: string;
  playable: boolean;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  /** Article lead; absent on rows minted before the column existed. */
  extract?: string;
  imageUrl: string | null;
  pageUrl: string;
  rarity: string;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  isSensitive: boolean;
  wantedAt: string;
}

function toView(row: {
  createdAt: Date;
  wikiTitle: string;
  card: {
    id: string;
    wikiTitle: string;
    displayTitle: string;
    snippet: string;
    /** Optional until the generated client is regenerated post-migration. */
    extract?: string;
    imageUrl: string | null;
    customImageUrl: string | null;
    pageUrl: string | null;
    rarity: Parameters<typeof computePower>[2];
    atk: number;
    def: number;
    pageviews: number;
    isSensitive: boolean;
  } | null;
}): WishlistCardView {
  const card = row.card;
  if (!card) {
    return {
      cardId: `article:${row.wikiTitle}`,
      playable: false,
      wikiTitle: row.wikiTitle,
      displayTitle: row.wikiTitle,
      snippet: '',
      imageUrl: null,
      pageUrl: wikipediaArticleUrl(row.wikiTitle),
      rarity: 'COMMON',
      rarityLabel: 'Not yet available',
      raritySlug: '',
      atk: 0,
      def: 0,
      power: 0,
      pageviews: 0,
      isSensitive: false,
      wantedAt: row.createdAt.toISOString(),
    };
  }
  const art = resolveCardImage({
    wikiTitle: card.wikiTitle,
    customImageUrl: card.customImageUrl,
    imageUrl: card.imageUrl,
  });
  return {
    cardId: card.id,
    playable: true,
    wikiTitle: card.wikiTitle,
    displayTitle: card.displayTitle,
    snippet: card.snippet,
    extract: card.extract,
    imageUrl: art.url,
    pageUrl: card.pageUrl ?? wikipediaArticleUrl(card.wikiTitle),
    rarity: card.rarity,
    rarityLabel: RARITY_LABELS[card.rarity],
    raritySlug: RARITY_SLUGS[card.rarity],
    atk: card.atk,
    def: card.def,
    power: computePower(card.atk, card.def, card.rarity),
    pageviews: card.pageviews,
    isSensitive: card.isSensitive,
    wantedAt: row.createdAt.toISOString(),
  };
}

/** What `toView` shows: a whole card row is three times heavier. */
const VIEW_SELECT = {
  id: true,
  wikiTitle: true,
  displayTitle: true,
  snippet: true,
  extract: true,
  imageUrl: true,
  customImageUrl: true,
  pageUrl: true,
  rarity: true,
  atk: true,
  def: true,
  pageviews: true,
  isSensitive: true,
} as const;

export const WISHLIST_PAGE_SIZE = 60;
export const WISHLIST_MAX_PAGE_SIZE = 200;

/**
 * Wanted articles for a profile, newest first (with a search, best first), one page at a time. A set can
 * add hundreds of rows in one click, so the list is never read whole. Null
 * user when unknown.
 */
export async function listWishlist(
  userId: string,
  options: {
    limit?: number;
    offset?: number;
    q?: string;
    /** Another player looking: how many of these cards they have, and the wisher still lacks. */
    viewerId?: string;
    /** Only the cards the viewer has. */
    ownedOnly?: boolean;
    /** The player's own list: how many lots of these cards they can bid on. */
    withLots?: boolean;
    /** The player's own list: only the cards a friend could trade them. */
    friendsHave?: boolean;
  } = {},
): Promise<{
  user: { id: string; username: string } | null;
  cards: WishlistCardView[];
  total: number;
  ownedTotal?: number;
  lots?: number;
  friendsHave?: number;
}> {
  const limit = Math.min(Math.max(options.limit ?? WISHLIST_PAGE_SIZE, 1), WISHLIST_MAX_PAGE_SIZE);
  const offset = Math.max(options.offset ?? 0, 0);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true },
  });
  if (!user) return { user: null, cards: [], total: 0 };
  // With a search, the best answers first instead of the newest.
  const answers = await searchWithin(options.q?.replace(/_/g, ' '), { wishedBy: userId });
  const tradable = options.withLots ? await wishesFriendsHave(userId) : null;
  const friendsOnly = options.friendsHave ? tradable : null;
  const found = answers && friendsOnly ? await onlyIn(answers, friendsOnly) : answers;
  const page = found?.slice(offset, offset + limit);
  const owned = options.viewerId
    ? {
        userId,
        card: { owners: { some: { userId: options.viewerId }, none: { userId } } },
      }
    : null;
  const where = owned && options.ownedOnly ? owned : (friendsOnly ?? { userId });
  const [listed, total, ownedTotal, lots, friendsHave] = await Promise.all([
    prisma.profileWishlist.findMany({
      where: { ...where, ...(page ? { wikiTitle: { in: page } } : {}) },
      include: { card: { select: VIEW_SELECT } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      skip: page ? 0 : offset,
    }),
    found ? found.length : prisma.profileWishlist.count({ where }),
    owned ? prisma.profileWishlist.count({ where: owned }) : undefined,
    options.withLots
      ? prisma.auction.count({
          where: {
            status: 'ACTIVE',
            expiresAt: { gt: new Date() },
            sellerId: { not: userId },
            card: { profileWantedBy: { some: { userId } } },
          },
        })
      : undefined,
    tradable ? prisma.profileWishlist.count({ where: tradable }) : undefined,
  ]);
  const rows = page ? inFoundOrder(listed, page, (row) => row.wikiTitle) : listed;
  // Article-only wishlist rows can resolve to a full card later without a
  // second write path. Match against the canonical Wikipedia title on read.
  const unresolvedTitles = rows.filter((row) => !row.card).map((row) => row.wikiTitle);
  const materialized = unresolvedTitles.length
    ? await prisma.card.findMany({
        where: { wikiTitle: { in: unresolvedTitles } },
        select: VIEW_SELECT,
      })
    : [];
  const byTitle = new Map(materialized.map((card) => [card.wikiTitle, card]));
  return {
    user: { id: user.id, username: user.username },
    cards: rows.map((row) =>
      toView({ ...row, card: row.card ?? byTitle.get(row.wikiTitle) ?? null }),
    ),
    total,
    ...(ownedTotal === undefined ? {} : { ownedTotal }),
    ...(lots === undefined ? {} : { lots }),
    ...(friendsHave === undefined ? {} : { friendsHave }),
  };
}

/** The titles of a search that are also among these wishes, in the same order. */
async function onlyIn(
  titles: readonly string[],
  wishes: Prisma.ProfileWishlistWhereInput,
): Promise<string[]> {
  const rows = await prisma.profileWishlist.findMany({
    where: { ...wishes, wikiTitle: { in: [...titles] } },
    select: { wikiTitle: true },
  });
  const kept = new Set(rows.map((row) => row.wikiTitle));
  return titles.filter((title) => kept.has(title));
}

/** Want an article. Idempotent: re-wanting resolves to the existing row. */
export async function addWishlist(
  userId: string,
  cardId: string,
): Promise<{ ok: true; card: WishlistCardView } | { ok: false; reason: 'UNKNOWN_CARD' }> {
  const card = await prisma.card.findUnique({
    where: { id: cardId },
    select: { wikiTitle: true },
  });
  if (!card) return { ok: false, reason: 'UNKNOWN_CARD' };
  // Two taps at once race to add the row, or one removes it under the other: ask again.
  const row = await retryOnConflict(
    () =>
      prisma.profileWishlist.upsert({
        where: { userId_wikiTitle: { userId, wikiTitle: card.wikiTitle } },
        create: { userId, cardId, wikiTitle: card.wikiTitle },
        update: { cardId },
        include: { card: { select: VIEW_SELECT } },
      }),
    { uniqueRace: true },
  );
  return { ok: true, card: toView(row) };
}

/** Stop wanting an article. Removing a non-want still succeeds. */
export async function removeWishlist(
  userId: string,
  input: { cardId?: string; wikiTitle?: string },
): Promise<{ removed: boolean }> {
  // A want added before the article had a card carries only its title.
  const card = input.cardId
    ? await prisma.card.findUnique({ where: { id: input.cardId }, select: { wikiTitle: true } })
    : null;
  const result = await prisma.profileWishlist.deleteMany({
    where: {
      userId,
      ...(input.cardId
        ? { OR: [{ cardId: input.cardId }, ...(card ? [{ wikiTitle: card.wikiTitle }] : [])] }
        : { wikiTitle: input.wikiTitle }),
    },
  });
  return { removed: result.count > 0 };
}

/** Most titles one bulk removal accepts, matching the bulk add. */
export const WISHLIST_BULK_MAX = 500;

/**
 * Stop wanting several articles at once, a whole collection set, or every
 * article. Adding is one click per set, so removing must be too.
 */
export async function removeWishlistBulk(
  userId: string,
  target: { wikiTitles: string[] } | { category: string } | { all: true },
): Promise<{ removed: number }> {
  if ('all' in target) {
    const result = await prisma.profileWishlist.deleteMany({ where: { userId } });
    return { removed: result.count };
  }
  if ('wikiTitles' in target) {
    if (target.wikiTitles.length === 0) return { removed: 0 };
    const result = await prisma.profileWishlist.deleteMany({
      where: { userId, wikiTitle: { in: target.wikiTitles } },
    });
    return { removed: result.count };
  }
  const removed = await prisma.$executeRaw`
    DELETE FROM profile_wishlist w
    USING collection_set_state state
    JOIN collection_set_members m
      ON m.snapshot_id = state.active_snapshot_id AND m.set_title = ${target.category}
    WHERE state.id = 1 AND w."userId" = ${userId} AND w."wikiTitle" = m.wiki_title
  `;
  return { removed };
}
