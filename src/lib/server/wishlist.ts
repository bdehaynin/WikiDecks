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

import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { computePower, RARITY_LABELS, RARITY_SLUGS } from '@/lib/scoring';
import { cardSearch } from '@/lib/search-text';
import { plainMatches } from './plain-search';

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
      pageUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(row.wikiTitle.replace(/ /g, '_'))}`,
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
    pageUrl: card.pageUrl ?? `https://en.wikipedia.org/wiki/${card.wikiTitle.replace(/ /g, '_')}`,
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

export const WISHLIST_PAGE_SIZE = 60;
export const WISHLIST_MAX_PAGE_SIZE = 200;

/**
 * Wanted articles for a profile, newest first, one page at a time. A set can
 * add hundreds of rows in one click, so the list is never read whole. Null
 * user when unknown.
 */
export async function listWishlist(
  userId: string,
  options: { limit?: number; offset?: number; q?: string } = {},
): Promise<{
  user: { id: string; username: string } | null;
  cards: WishlistCardView[];
  total: number;
}> {
  const limit = Math.min(Math.max(options.limit ?? WISHLIST_PAGE_SIZE, 1), WISHLIST_MAX_PAGE_SIZE);
  const offset = Math.max(options.offset ?? 0, 0);
  const q = cardSearch(options.q?.replace(/_/g, ' ')).slice(0, 100);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true },
  });
  if (!user) return { user: null, cards: [], total: 0 };
  const plain = await plainMatches(options.q?.replace(/_/g, ' '), { wishedBy: userId });
  const where = {
    userId,
    ...(q
      ? {
          OR: [
            { wikiTitle: { contains: q, mode: 'insensitive' as const } },
            ...(plain.length ? [{ cardId: { in: plain } }] : []),
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.profileWishlist.findMany({
      where,
      include: { card: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      skip: offset,
    }),
    prisma.profileWishlist.count({ where }),
  ]);
  // Article-only wishlist rows can resolve to a full card later without a
  // second write path. Match against the canonical Wikipedia title on read.
  const unresolvedTitles = rows.filter((row) => !row.card).map((row) => row.wikiTitle);
  const materialized = unresolvedTitles.length
    ? await prisma.card.findMany({ where: { wikiTitle: { in: unresolvedTitles } } })
    : [];
  const byTitle = new Map(materialized.map((card) => [card.wikiTitle, card]));
  return {
    user: { id: user.id, username: user.username },
    cards: rows.map((row) =>
      toView({ ...row, card: row.card ?? byTitle.get(row.wikiTitle) ?? null }),
    ),
    total,
  };
}

/** Want an article. Idempotent: re-wanting resolves to the existing row. */
export async function addWishlist(
  userId: string,
  cardId: string,
): Promise<{ ok: true; card: WishlistCardView } | { ok: false; reason: 'UNKNOWN_CARD' }> {
  const card = await prisma.card.findUnique({ where: { id: cardId } });
  if (!card) return { ok: false, reason: 'UNKNOWN_CARD' };
  const row = await prisma.profileWishlist.upsert({
    where: { userId_wikiTitle: { userId, wikiTitle: card.wikiTitle } },
    create: { userId, cardId, wikiTitle: card.wikiTitle },
    update: { cardId },
    include: { card: true },
  });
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
