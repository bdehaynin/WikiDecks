/**
 * lib/server/collections.ts
 * ---------------------------------------------------------------------------
 * Category-set assembly and reward claiming.
 *
 * Sets derive from `Card.primaryCategory` (one set per distinct value).
 * Completion compares catalogue size against the caller's owned copies, so
 * trading a set card away un-completes the set - progress is always live,
 * never cached.
 */

import 'server-only';

import { resolveCardImage } from '@/lib/artwork-overrides';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { rarestInSet, setProgress, setReward } from '@/lib/collections';
import { prisma } from '@/lib/prisma';
import { ensureCatalogueDerivedData } from './catalogue-maintenance';
import { isTransactionConflict } from './transaction-errors';
import type { Prisma } from '@/generated/prisma/client';

export interface SetCardView {
  cardId: string;
  displayTitle: string;
  imageUrl: string | null;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  owned: boolean;
}

export interface CollectionSetView {
  category: string;
  owned: number;
  total: number;
  percent: number;
  complete: boolean;
  reward: number;
  claimed: boolean;
  claimedAt: string | null;
  rarities: RarityTier[];
}

export interface CollectionSetCardPage {
  cards: SetCardView[];
  nextCursor: string | null;
}

function toSetCard(
  card: {
    id: string;
    displayTitle: string;
    imageUrl: string | null;
    customImageUrl: string | null;
    wikiTitle: string;
    rarity: RarityTier;
    atk: number;
    def: number;
  },
  owned: boolean,
): SetCardView {
  const art = resolveCardImage({
    wikiTitle: card.wikiTitle,
    customImageUrl: card.customImageUrl,
    imageUrl: card.imageUrl,
  });
  return {
    cardId: card.id,
    displayTitle: card.displayTitle,
    imageUrl: art.url,
    rarity: card.rarity,
    rarityLabel: RARITY_LABELS[card.rarity],
    raritySlug: RARITY_SLUGS[card.rarity],
    atk: card.atk,
    def: card.def,
    power: computePower(card.atk, card.def, card.rarity),
    owned,
  };
}

/**
 * Every set with the caller's progress, reward and claim state.
 *
 * Ordering: claimable (complete + unclaimed) first, then by completion
 * percent descending, then name - the next payout is always on top.
 */
export async function getCollectionSets(userId: string): Promise<{ sets: CollectionSetView[] }> {
  // Pushed (never migrated) databases miss the set-stat rows and their
  // triggers: heal them before reading.
  await ensureCatalogueDerivedData();
  // Catalogue totals come from trigger-maintained category/rarity counters,
  // avoiding a full cards-table aggregate for every overview request. Owned
  // progress is derived only from this user's copies and counts distinct cards.
  const [groups, claims] = await Promise.all([
    prisma.$queryRaw<Array<{ category: string; rarity: RarityTier; total: number; owned: number }>>`
      WITH owned AS (
        SELECT c."primaryCategory" AS category,
               c.rarity::text AS rarity,
               COUNT(DISTINCT c.id)::int AS owned
        FROM user_cards uc
        JOIN cards c ON c.id = uc."cardId"
        WHERE uc."userId" = ${userId}
          AND c."primaryCategory" IS NOT NULL
        GROUP BY c."primaryCategory", c.rarity
      )
      SELECT stats.category,
             stats.rarity,
             stats.total,
             COALESCE(owned.owned, 0)::int AS owned
      FROM category_set_stats stats
      LEFT JOIN owned
        ON owned.category = stats.category AND owned.rarity = stats.rarity
    `,
    prisma.categoryRewardClaim.findMany({
      where: { userId },
      select: { category: true, claimedAt: true },
    }),
  ]);

  const claimedBy = new Map(claims.map((claim) => [claim.category, claim.claimedAt]));
  const byCategory = new Map<string, typeof groups>();
  for (const group of groups) {
    const bucket = byCategory.get(group.category) ?? [];
    bucket.push(group);
    byCategory.set(group.category, bucket);
  }

  const sets: CollectionSetView[] = [...byCategory.entries()].map(([category, members]) => {
    const total = members.reduce((sum, group) => sum + group.total, 0);
    const owned = members.reduce((sum, group) => sum + group.owned, 0);
    const progress = setProgress(category, owned, total);
    const reward = setReward(total, rarestInSet(members.map((group) => group.rarity)));
    const claimedAt = claimedBy.get(category) ?? null;
    return {
      category,
      owned: progress.owned,
      total: progress.total,
      percent: progress.percent,
      complete: progress.complete,
      reward,
      claimed: claimedAt !== null,
      claimedAt: claimedAt?.toISOString() ?? null,
      rarities: [...new Set(members.map((group) => group.rarity))],
    };
  });

  sets.sort((a, b) => {
    const aReady = a.complete && !a.claimed ? 0 : 1;
    const bReady = b.complete && !b.claimed ? 0 : 1;
    return aReady - bReady || b.percent - a.percent || a.category.localeCompare(b.category);
  });

  return { sets };
}

const SET_CARD_PAGE_SIZE = 60;

function decodeSetCursor(raw: string | null): { pageviews: number; id: string } | null {
  if (!raw || raw.length > 256) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      pageviews?: unknown;
      id?: unknown;
    };
    if (
      typeof value.pageviews !== 'number' ||
      !Number.isSafeInteger(value.pageviews) ||
      typeof value.id !== 'string' ||
      value.id.length === 0 ||
      value.id.length > 64
    ) {
      return null;
    }
    return { pageviews: value.pageviews, id: value.id };
  } catch {
    return null;
  }
}

/** Load a bounded page for one expanded set, with optional card filters. */
export async function getCollectionSetCards(
  userId: string,
  options: {
    category: string;
    search?: string;
    rarity?: RarityTier | null;
    cursor?: string | null;
  },
): Promise<CollectionSetCardPage> {
  const category = options.category.trim();
  if (!category || category.length > 120) throw new Error('Invalid collection category.');
  const cursor = decodeSetCursor(options.cursor ?? null);
  if (options.cursor && !cursor) throw new Error('Invalid collection cursor.');
  const search = options.search?.trim().slice(0, 80) ?? '';
  const cards = await prisma.card.findMany({
    where: {
      primaryCategory: category,
      ...(options.rarity ? { rarity: options.rarity } : {}),
      ...(search || cursor
        ? {
            AND: [
              ...(search
                ? [
                    {
                      OR: [
                        { displayTitle: { contains: search, mode: 'insensitive' as const } },
                        { wikiTitle: { contains: search, mode: 'insensitive' as const } },
                      ],
                    },
                  ]
                : []),
              ...(cursor
                ? [
                    {
                      OR: [
                        { pageviews: { lt: cursor.pageviews } },
                        { pageviews: cursor.pageviews, id: { lt: cursor.id } },
                      ],
                    },
                  ]
                : []),
            ],
          }
        : {}),
    },
    select: {
      id: true,
      displayTitle: true,
      imageUrl: true,
      customImageUrl: true,
      wikiTitle: true,
      rarity: true,
      atk: true,
      def: true,
      pageviews: true,
    },
    orderBy: [{ pageviews: 'desc' }, { id: 'desc' }],
    take: SET_CARD_PAGE_SIZE + 1,
  });
  const hasMore = cards.length > SET_CARD_PAGE_SIZE;
  const page = cards.slice(0, SET_CARD_PAGE_SIZE);
  const ownedRows = page.length
    ? await prisma.userCard.findMany({
        where: { userId, cardId: { in: page.map((card) => card.id) } },
        select: { cardId: true },
        distinct: ['cardId'],
      })
    : [];
  const ownedIds = new Set(ownedRows.map((row) => row.cardId));
  const last = page.at(-1);
  const nextCursor =
    hasMore && last
      ? Buffer.from(JSON.stringify({ pageviews: last.pageviews, id: last.id }), 'utf8').toString(
          'base64url',
        )
      : null;

  return {
    cards: page.map((card) => toSetCard(card, ownedIds.has(card.id))),
    nextCursor,
  };
}

export type ClaimRewardResult =
  | { kind: 'ok'; category: string; reward: number; coins: number }
  | { kind: 'not_found' }
  | { kind: 'incomplete'; owned: number; total: number }
  | { kind: 'already_claimed' };

/** Retry the complete database-only claim after serialization conflicts. */
async function claimTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(run, { isolationLevel: 'Serializable' });
    } catch (error) {
      const conflict = isTransactionConflict(error);
      if (!conflict || attempt >= 2) throw error;
    }
  }
}

export async function claimCategoryReward(
  userId: string,
  category: string,
): Promise<ClaimRewardResult> {
  return claimTransaction(async (tx) => {
    // Aggregate in Postgres: a large category returns at most six rows,
    // rather than transferring every member ID just to count its size.
    const members = await tx.card.groupBy({
      by: ['rarity'],
      where: { primaryCategory: category },
      _count: { _all: true },
    });
    const total = members.reduce((sum, group) => sum + group._count._all, 0);
    if (total === 0) return { kind: 'not_found' } as const;

    const owned = await tx.card.count({
      where: { primaryCategory: category, owners: { some: { userId } } },
    });
    if (owned < total) {
      return { kind: 'incomplete', owned, total } as const;
    }

    const existing = await tx.categoryRewardClaim.findUnique({
      where: { userId_category: { userId, category } },
      select: { id: true },
    });
    if (existing) return { kind: 'already_claimed' } as const;

    const reward = setReward(total, rarestInSet(members.map((group) => group.rarity)));

    // The unique pair is the double-claim backstop: a concurrent claim
    // collides here instead of paying twice (handled as already_claimed
    // by the route's P2002 branch).
    await tx.categoryRewardClaim.create({
      data: { userId, category, reward },
    });
    const updated = await tx.user.update({
      where: { id: userId },
      data: { coins: { increment: reward } },
      select: { coins: true },
    });

    return { kind: 'ok', category, reward, coins: updated.coins } as const;
  });
}
