/**
 * lib/server/season-recap.ts
 * ---------------------------------------------------------------------------
 * Gathers one player's own counts for the season recap. Read-only. A shared
 * recap shows exactly the same counts, never anything more.
 */

import { wikipediaArticleUrl } from '@/lib/card-details';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { Prisma } from '@/generated/prisma/client';
import type { DisplayCard } from '@/lib/card-types';
import { BATTLE_VICTORY_POINTS } from '@/lib/guilds';
import { prisma } from '@/lib/prisma';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { buildSeasonRecap, isShareableRecapYear, type SeasonRecap } from '@/lib/season-recap';
import { TRADE_ACCEPTED } from '@/lib/trades';
import { cardsPulled } from './cards-pulled';
import { CARD_FACE_SELECT } from './card-face-select';
import { verifyRecapShareCode } from './recap-share';

/** Enough copies to find a favourite category without reading a whole binder. */
const CATEGORY_SAMPLE = 2000;

type FaceRow = {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  imageUrl: string | null;
  customImageUrl: string | null;
  pageUrl: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  qScore: number | null;
  pageviews: number;
  categories: string[];
  isSensitive: boolean;
};

export function faceRowToDisplayCard(row: FaceRow, acquiredAt: Date | null): DisplayCard {
  const art = resolveCardImage({
    wikiTitle: row.wikiTitle,
    customImageUrl: row.customImageUrl,
    imageUrl: row.imageUrl,
  });
  return {
    id: row.id,
    wikiTitle: row.wikiTitle,
    displayTitle: row.displayTitle,
    snippet: row.snippet,
    imageUrl: art.url,
    rarity: row.rarity,
    rarityLabel: RARITY_LABELS[row.rarity],
    raritySlug: RARITY_SLUGS[row.rarity],
    qScore: row.qScore,
    atk: row.atk,
    def: row.def,
    power: computePower(row.atk, row.def, row.rarity),
    pageviews: row.pageviews,
    categories: row.categories,
    pageUrl: row.pageUrl ?? wikipediaArticleUrl(row.wikiTitle),
    isFavorite: false,
    acquiredAt: acquiredAt?.toISOString() ?? null,
    degraded: [],
    isSensitive: row.isSensitive,
  };
}

export async function loadSeasonRecap(userId: string, year: number): Promise<SeasonRecap | null> {
  const from = new Date(Date.UTC(year, 0, 1));
  const to = new Date(Date.UTC(year + 1, 0, 1));
  const inYear = { gte: from, lt: to };

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { username: true, createdAt: true },
  });
  if (!user) return null;
  // A copy keeps the date its first owner got it: one older than the account came by trade.
  const sinceJoining = {
    ...inYear,
    gte: user.createdAt > inYear.gte ? user.createdAt : inYear.gte,
  };

  // A copy bought or traded for since belongs to its former owner's year.
  const heldThen = {
    NOT: {
      OR: [
        {
          auctions: {
            some: {
              highestBidderId: userId,
              status: { in: ['SOLD', 'COMPLETED'] },
              updatedAt: { gte: to },
            },
          },
        },
        { tradeCards: { some: { trade: { status: TRADE_ACCEPTED, resolvedAt: { gte: to } } } } },
      ],
    },
  } satisfies Prisma.UserCardWhereInput;

  const [
    cardsHeld,
    pulled,
    owned,
    sample,
    first,
    best,
    battlesWon,
    tradesCompleted,
    auctionsSold,
    worldFirsts,
  ] = await Promise.all([
    prisma.userCard.count({ where: { userId, acquiredAt: inYear, ...heldThen } }),
    // Cards recycled or traded up since were collected that year all the same.
    prisma.$queryRaw<Array<{ count: number }>>`
      SELECT ${cardsPulled(
        Prisma.sql`${userId}`,
        Prisma.sql`${inYear.gte}`,
        Prisma.sql`${inYear.lt}`,
      )} AS "count"
    `,
    prisma.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(DISTINCT "cardId")::int AS "count" FROM "user_cards" WHERE "userId" = ${userId}
    `,
    prisma.userCard.findMany({
      where: { userId, acquiredAt: inYear, ...heldThen },
      orderBy: { acquiredAt: 'desc' },
      take: CATEGORY_SAMPLE,
      select: { card: { select: { categories: true } } },
    }),
    prisma.userCard.findFirst({
      where: { userId, acquiredAt: sinceJoining, ...heldThen },
      orderBy: { acquiredAt: 'asc' },
      select: { acquiredAt: true, card: { select: CARD_FACE_SELECT } },
    }),
    prisma.userCard.findFirst({
      where: { userId, acquiredAt: sinceJoining, ...heldThen },
      orderBy: [{ card: { rarity: 'desc' } }, { card: { pageviews: 'desc' } }],
      select: { acquiredAt: true, card: { select: CARD_FACE_SELECT } },
    }),
    prisma.playerActivity.count({
      where: {
        userId,
        kind: 'BATTLE',
        createdAt: inYear,
        // Old group battles left a row for every player, with full points for the winner only.
        NOT: { sourceKey: { startsWith: 'group:' }, points: { lt: BATTLE_VICTORY_POINTS } },
      },
    }),
    prisma.trade.count({
      where: {
        status: TRADE_ACCEPTED,
        resolvedAt: inYear,
        OR: [{ senderId: userId }, { receiverId: userId }],
      },
    }),
    prisma.auction.count({
      where: { sellerId: userId, status: { in: ['SOLD', 'COMPLETED'] }, updatedAt: inYear },
    }),
    prisma.card.count({ where: { firstPulledByUserId: userId, firstPulledAt: inYear } }),
  ]);

  return buildSeasonRecap({
    year,
    username: user.username,
    joinedAt: user.createdAt.toISOString(),
    cardsCollected: Math.max(cardsHeld, pulled[0]?.count ?? 0),
    uniqueOwned: owned[0]?.count ?? 0,
    battlesWon,
    tradesCompleted,
    auctionsSold,
    worldFirsts,
    categories: sample.flatMap((row) => row.card.categories),
    firstCard: first ? faceRowToDisplayCard(first.card as FaceRow, first.acquiredAt) : null,
    bestCard: best ? faceRowToDisplayCard(best.card as FaceRow, best.acquiredAt) : null,
  });
}

/**
 * The recap behind a share code (`/recap/<code>`), or null when the code does
 * not verify, names a year still to come, or the player is gone.
 */
export async function loadSharedSeasonRecap(
  code: string,
  now: Date = new Date(),
): Promise<SeasonRecap | null> {
  const target = verifyRecapShareCode(code);
  if (!target || !isShareableRecapYear(target.year, now)) return null;
  return loadSeasonRecap(target.userId, target.year);
}
