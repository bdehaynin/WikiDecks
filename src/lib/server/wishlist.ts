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

/** Wanted articles for a profile, newest first. Null user when unknown. */
export async function listWishlist(
  userId: string,
): Promise<{ user: { id: string; username: string } | null; cards: WishlistCardView[] }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true },
  });
  if (!user) return { user: null, cards: [] };
  const rows = await prisma.profileWishlist.findMany({
    where: { userId },
    include: { card: true },
    orderBy: { createdAt: 'desc' },
  });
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
  const result = await prisma.profileWishlist.deleteMany({
    where: {
      userId,
      ...(input.cardId ? { cardId: input.cardId } : { wikiTitle: input.wikiTitle }),
    },
  });
  return { removed: result.count > 0 };
}
