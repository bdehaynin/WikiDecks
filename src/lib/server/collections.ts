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
  cards: SetCardView[];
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
  const [cards, ownedIds, claims] = await Promise.all([
    prisma.card.findMany({
      where: { primaryCategory: { not: null } },
      select: {
        id: true,
        displayTitle: true,
        imageUrl: true,
        customImageUrl: true,
        wikiTitle: true,
        rarity: true,
        atk: true,
        def: true,
        primaryCategory: true,
      },
      orderBy: [{ primaryCategory: 'asc' }, { pageviews: 'desc' }],
    }),
    prisma.userCard
      .findMany({
        where: { userId, card: { primaryCategory: { not: null } } },
        select: { cardId: true },
      })
      .then((rows) => new Set(rows.map((row) => row.cardId))),
    prisma.categoryRewardClaim.findMany({
      where: { userId },
      select: { category: true, claimedAt: true },
    }),
  ]);

  const claimedBy = new Map(claims.map((claim) => [claim.category, claim.claimedAt]));
  const byCategory = new Map<string, typeof cards>();
  for (const card of cards) {
    const category = card.primaryCategory ?? '';
    if (!category) continue;
    const bucket = byCategory.get(category) ?? [];
    bucket.push(card);
    byCategory.set(category, bucket);
  }

  const sets: CollectionSetView[] = [...byCategory.entries()].map(([category, members]) => {
    const owned = members.filter((card) => ownedIds.has(card.id)).length;
    const progress = setProgress(category, owned, members.length);
    const reward = setReward(members.length, rarestInSet(members.map((card) => card.rarity)));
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
      cards: members.map((card) => toSetCard(card, ownedIds.has(card.id))),
    };
  });

  sets.sort((a, b) => {
    const aReady = a.complete && !a.claimed ? 0 : 1;
    const bReady = b.complete && !b.claimed ? 0 : 1;
    return aReady - bReady || b.percent - a.percent || a.category.localeCompare(b.category);
  });

  return { sets };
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
