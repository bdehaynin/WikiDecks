/**
 * lib/server/collections.ts
 * ---------------------------------------------------------------------------
 * Category-set assembly and reward claiming.
 *
 * Sets derive from direct Wikipedia topic memberships, so one card may
 * belong to multiple independent sets without rolling up to parent topics.
 * Completion compares catalogue size against the caller's owned copies, so
 * trading a set card away un-completes the set - a player's progress is always
 * live; only the sets themselves, the same for everyone, are cached.
 */

import 'server-only';

import { unstable_cache } from 'next/cache';

import { coinReason } from '@/lib/coin-ledger';
import { isCollectionSetCategory, MIN_COLLECTION_SET_SIZE } from '@/lib/categories/popular';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { COLLECTION_SET_REWARDS_BY_NAME } from '@/lib/collection-set-rewards';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { collectableTotal, rarestInSet, setProgress, setReward } from '@/lib/collections';
import { prisma } from '@/lib/prisma';
import { retryOnConflict } from './transaction-errors';
import { type Prisma } from '@/generated/prisma/client';
import { friendIds } from './friends-feed';
import { searchWithin } from './scoped-search';

export interface SetCardView {
  cardId: string;
  wikiTitle: string;
  displayTitle: string;
  imageUrl: string | null;
  snippet?: string;
  isSensitive?: boolean;
  /** Unknown until the full Wikipedia profile has been fetched and stored. */
  rarity: RarityTier | null;
  rarityLabel: string | null;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  owned: boolean;
  /** Missing, and another player is auctioning a copy right now. */
  atAuction?: true;
  /** Missing, and a friend has a copy they could trade. */
  friendHas?: true;
  playable: boolean;
  /** With a search: its place among the answers, 0 for the best. */
  matchRank?: number;
}

export interface CollectionSetView {
  category: string;
  /** The collection's theme (History, Nature, Science...). */
  theme: string;
  description: string;
  rewardTitle: string;
  targetCount: number;
  difficultyTier: 'Medium' | 'Large' | 'Apex';
  owned: number;
  total: number;
  percent: number;
  complete: boolean;
  reward: number;
  claimed: boolean;
  claimedAt: string | null;
  rarities: RarityTier[];
  /** Articles of this set on the caller's wishlist. */
  wishlisted: number;
  /** Pictures of its most read articles, for the cover. */
  covers: SetCover[];
}

export interface SetCover {
  title: string;
  imageUrl: string;
}

const SET_COVERS = 3;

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
    snippet?: string | null;
    isSensitive?: boolean | null;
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
    wikiTitle: card.wikiTitle,
    displayTitle: card.displayTitle,
    imageUrl: art.url,
    snippet: card.snippet ?? '',
    isSensitive: card.isSensitive ?? false,
    rarity: card.rarity,
    rarityLabel: RARITY_LABELS[card.rarity],
    raritySlug: RARITY_SLUGS[card.rarity],
    atk: card.atk,
    def: card.def,
    power: computePower(card.atk, card.def, card.rarity),
    owned,
    playable: true,
  };
}

/**
 * The active sets with their card counts per rarity, the same for everyone.
 * The curated snapshot includes every eligible source article, so counting
 * looks up some 18,000 cards: 4.7 s in Production when they are not in memory.
 */
const setCatalogue = unstable_cache(
  () => prisma.$queryRaw<
    Array<{
      category: string;
      theme: string;
      description: string;
      targetCount: number;
      difficultyTier: 'Medium' | 'Large' | 'Apex';
      rarity: RarityTier | null;
      total: number;
      available: number;
      art: Array<{
        wikiTitle: string;
        title: string;
        views: number;
        imageUrl: string | null;
        customImageUrl: string | null;
      }> | null;
    }>
  >`
    SELECT d.title AS category,
           d.family AS theme,
           d.description,
           d.target_count::int AS "targetCount",
           d.difficulty_tier AS "difficultyTier",
           c.rarity::text AS rarity,
           d.member_count::int AS total,
           COUNT(DISTINCT c.id)::int AS available,
           TO_JSON((ARRAY_AGG(
             JSON_BUILD_OBJECT(
               'wikiTitle', c."wikiTitle", 'title', c."displayTitle", 'views', c.pageviews,
               'imageUrl', c."imageUrl", 'customImageUrl', c."customImageUrl"
             ) ORDER BY c.pageviews DESC, c.id
           ) FILTER (
             WHERE NOT c."isSensitive" AND COALESCE(c."customImageUrl", c."imageUrl") IS NOT NULL
           ))[1:3]) AS art
    FROM collection_set_state state
    JOIN collection_set_definitions d ON d.snapshot_id = state.active_snapshot_id
    LEFT JOIN collection_set_members m
      ON m.snapshot_id = d.snapshot_id AND m.set_title = d.title
    LEFT JOIN cards c ON c."wikiTitle" = m.wiki_title
    WHERE state.id = 1
    GROUP BY d.title, d.family, d.description, d.target_count, d.difficulty_tier, d.member_count, c.rarity
  `,
  ['collection-set-catalogue-v2'],
  { revalidate: 600 },
);

/**
 * Every set with the caller's progress, reward and claim state.
 *
 * Ordering: claimable (complete + unclaimed) first, then by completion
 * percent descending, then name - the next payout is always on top.
 *
 * `userId` is null for a visitor: the list is the same, with nothing owned,
 * claimed or wishlisted.
 */
export async function getCollectionSets(
  userId: string | null,
): Promise<{ sets: CollectionSetView[] }> {
  const [groups, ownedCounts, claims, wishlistCounts] = await Promise.all([
    setCatalogue(),
    // From the player's own cards, so it stays small however large the sets are.
    userId
      ? prisma.$queryRaw<Array<{ category: string; owned: number }>>`
      SELECT m.set_title AS category, COUNT(DISTINCT c.id)::int AS owned
      FROM user_cards uc
      JOIN cards c ON c.id = uc."cardId"
      JOIN collection_set_state state ON state.id = 1
      JOIN collection_set_members m
        ON m.snapshot_id = state.active_snapshot_id AND m.wiki_title = c."wikiTitle"
      WHERE uc."userId" = ${userId}
      GROUP BY m.set_title
    `
      : Promise.resolve([]),
    userId
      ? prisma.categoryRewardClaim.findMany({
          where: { userId },
          select: { category: true, claimedAt: true },
        })
      : Promise.resolve([]),
    // Starts from the player's own wishlist rows, so it stays small however
    // large the sets are.
    userId
      ? prisma.$queryRaw<Array<{ category: string; wishlisted: number }>>`
      SELECT m.set_title AS category, COUNT(DISTINCT m.wiki_title)::int AS wishlisted
      FROM profile_wishlist w
      JOIN collection_set_state state ON state.id = 1
      JOIN collection_set_members m
        ON m.snapshot_id = state.active_snapshot_id AND m.wiki_title = w."wikiTitle"
      WHERE w."userId" = ${userId}
      GROUP BY m.set_title
    `
      : Promise.resolve([]),
  ]);
  const ownedBy = new Map(ownedCounts.map((row) => [row.category, row.owned]));
  const wishlistedBy = new Map(wishlistCounts.map((row) => [row.category, row.wishlisted]));

  const claimedBy = new Map(claims.map((claim) => [claim.category, claim.claimedAt]));
  const byCategory = new Map<string, typeof groups>();
  for (const group of groups) {
    const bucket = byCategory.get(group.category) ?? [];
    bucket.push(group);
    byCategory.set(group.category, bucket);
  }

  const sets: CollectionSetView[] = [...byCategory.entries()]
    .map(([category, members]) => {
      const total = collectableTotal(
        members[0]?.total ?? 0,
        members.reduce((sum, group) => sum + group.available, 0),
      );
      const owned = ownedBy.get(category) ?? 0;
      const progress = setProgress(category, owned, total);
      const rewardInfo = COLLECTION_SET_REWARDS_BY_NAME.get(category);
      const reward =
        rewardInfo?.rewardCoins ??
        setReward(
          total,
          rarestInSet(members.flatMap((group) => (group.rarity ? [group.rarity] : []))),
        );
      const claimedAt = claimedBy.get(category) ?? null;
      return {
        category,
        theme: members[0]?.theme ?? '',
        description: members[0]?.description ?? '',
        rewardTitle: rewardInfo?.rewardTitle ?? '',
        targetCount: members[0]?.targetCount ?? 0,
        difficultyTier: members[0]?.difficultyTier ?? 'Medium',
        owned: progress.owned,
        total: progress.total,
        percent: progress.percent,
        complete: progress.complete,
        reward,
        claimed: claimedAt !== null,
        claimedAt: claimedAt?.toISOString() ?? null,
        rarities: [...new Set(members.flatMap((group) => (group.rarity ? [group.rarity] : [])))],
        wishlisted: Math.min(wishlistedBy.get(category) ?? 0, total),
        covers: members
          .flatMap((group) => group.art ?? [])
          .sort((a, b) => b.views - a.views)
          .flatMap(({ title, ...card }) => {
            const { url } = resolveCardImage(card);
            return url ? [{ title, imageUrl: url }] : [];
          })
          .slice(0, SET_COVERS),
      };
    })
    .filter((set) => set.total >= MIN_COLLECTION_SET_SIZE);

  sets.sort((a, b) => {
    const aReady = a.complete && !a.claimed ? 0 : 1;
    const bReady = b.complete && !b.claimed ? 0 : 1;
    return aReady - bReady || b.percent - a.percent || a.category.localeCompare(b.category);
  });

  return { sets };
}

// The window sorts owned cards first, so it needs most of a set at once: one
// page covers nearly every set, where pages of 60 took up to eight round trips.
export const SET_CARD_PAGE_SIZE = 480;

function decodeSetCursor(raw: string | null): { pageviews: number; id: number } | null {
  if (!raw || raw.length > 256) return null;
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      pageviews?: unknown;
      id?: unknown;
    };
    if (
      typeof value.pageviews !== 'number' ||
      !Number.isSafeInteger(value.pageviews) ||
      typeof value.id !== 'number' ||
      !Number.isSafeInteger(value.id) ||
      value.id <= 0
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
  userId: string | null,
  options: {
    category: string;
    search?: string;
    rarity?: RarityTier | null;
    cursor?: string | null;
  },
): Promise<CollectionSetCardPage> {
  const category = options.category.trim();
  if (!category || category.length > 120 || !isCollectionSetCategory(category)) {
    throw new Error('Invalid collection category.');
  }
  const cursor = decodeSetCursor(options.cursor ?? null);
  if (options.cursor && !cursor) throw new Error('Invalid collection cursor.');
  const [found, friends] = await Promise.all([
    searchWithin(options.search, { memberOf: category }),
    userId ? friendIds(userId) : [],
  ]);
  const place = found && new Map(found.map((title, index) => [title, index]));
  const cards = await prisma.$queryRaw<
    Array<{
      id: string | null;
      pageId: number;
      displayTitle: string;
      imageUrl: string | null;
      customImageUrl: string | null;
      wikiTitle: string;
      rarity: RarityTier | null;
      atk: number | null;
      def: number | null;
      pageviews: number | null;
      snippet: string | null;
      isSensitive: boolean | null;
      owned: boolean;
      atAuction: boolean;
      friendHas: boolean;
    }>
  >`
    SELECT c.id, m.page_id AS "pageId",
           COALESCE(c."displayTitle", m.wiki_title) AS "displayTitle",
           c."imageUrl", c."customImageUrl", m.wiki_title AS "wikiTitle",
           c.rarity::text AS rarity, c.atk, c.def, c.pageviews, c.snippet, c."isSensitive",
           EXISTS (SELECT 1 FROM user_cards uc WHERE uc."cardId"=c.id AND uc."userId"=${userId}) AS owned,
           EXISTS (SELECT 1 FROM auctions a WHERE a."cardId"=c.id AND a.status='ACTIVE'
             AND a."expiresAt" > ${new Date()} AND a."sellerId" <> ${userId}) AS "atAuction",
           EXISTS (SELECT 1 FROM user_cards uc WHERE uc."cardId"=c.id AND uc."userId" = ANY (${friends}::text[])
             AND NOT uc."isFavorite" AND NOT uc."inAuction") AS "friendHas"
    FROM collection_set_state state
    JOIN collection_set_members m ON m.snapshot_id=state.active_snapshot_id AND m.set_title=${category}
    LEFT JOIN cards c ON c."wikiTitle"=m.wiki_title
    WHERE state.id=1
      AND (${options.rarity ?? null}::text IS NULL OR c.rarity::text=${options.rarity ?? null})
      AND (${found}::text[] IS NULL OR m.wiki_title = ANY (${found}::text[]))
      AND (${cursor?.pageviews ?? null}::int IS NULL OR COALESCE(c.pageviews, 0) < ${cursor?.pageviews ?? null}
        OR (COALESCE(c.pageviews, 0)=${cursor?.pageviews ?? null} AND m.page_id < ${cursor?.id ?? 0}))
    ORDER BY COALESCE(c.pageviews, 0) DESC, m.page_id DESC
    LIMIT ${SET_CARD_PAGE_SIZE + 1}
  `;
  const hasMore = cards.length > SET_CARD_PAGE_SIZE;
  const page = cards.slice(0, SET_CARD_PAGE_SIZE);
  const last = page.at(-1);
  const nextCursor =
    hasMore && last
      ? Buffer.from(
          JSON.stringify({ pageviews: last.pageviews ?? 0, id: last.pageId }),
          'utf8',
        ).toString('base64url')
      : null;

  return {
    cards: page.map((card) => ({
      ...(place ? { matchRank: place.get(card.wikiTitle) } : {}),
      ...(card.atAuction && !card.owned ? { atAuction: true as const } : {}),
      ...(card.friendHas && !card.owned ? { friendHas: true as const } : {}),
      ...(card.id
        ? toSetCard(
            { ...card, id: card.id, rarity: card.rarity!, atk: card.atk!, def: card.def! },
            card.owned,
          )
        : {
            cardId: `wiki-page-${card.pageId}`,
            wikiTitle: card.wikiTitle,
            displayTitle: card.displayTitle,
            imageUrl: null,
            rarity: null,
            rarityLabel: null,
            raritySlug: '',
            atk: 0,
            def: 0,
            power: 0,
            owned: false,
            playable: false,
          }),
    })),
    nextCursor,
  };
}

export type ClaimRewardResult =
  | { kind: 'ok'; category: string; reward: number; coins: number; rewardTitle: string }
  | { kind: 'not_found' }
  | { kind: 'incomplete'; owned: number; total: number }
  | { kind: 'too_small'; total: number; minimum: number }
  | { kind: 'already_claimed' };

/** Retry the complete database-only claim after serialization conflicts. */
async function claimTransaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return retryOnConflict(() => prisma.$transaction(run, { isolationLevel: 'Serializable' }));
}

export async function claimCategoryReward(
  userId: string,
  category: string,
): Promise<ClaimRewardResult> {
  if (!category.trim() || !isCollectionSetCategory(category)) return { kind: 'not_found' };
  return claimTransaction(async (tx) => {
    const [set] = await tx.$queryRaw<Array<{ total: number; available: number; owned: number }>>`
      SELECT d.member_count::int AS total,
             COUNT(DISTINCT c.id)::int AS available,
             COUNT(DISTINCT c.id) FILTER (WHERE uc."cardId" IS NOT NULL)::int AS owned
      FROM collection_set_state state
      JOIN collection_set_definitions d ON d.snapshot_id=state.active_snapshot_id AND d.title=${category}
      LEFT JOIN collection_set_members m ON m.snapshot_id=d.snapshot_id AND m.set_title=d.title
      LEFT JOIN cards c ON c."wikiTitle"=m.wiki_title
      LEFT JOIN user_cards uc ON uc."cardId"=c.id AND uc."userId"=${userId}
      WHERE state.id=1 GROUP BY d.member_count
    `;
    if (!set) return { kind: 'not_found' } as const;
    const total = collectableTotal(set.total, set.available);
    if (total < MIN_COLLECTION_SET_SIZE) {
      return { kind: 'too_small', total, minimum: MIN_COLLECTION_SET_SIZE } as const;
    }

    const owned = set.owned;
    if (owned < total) {
      return { kind: 'incomplete', owned, total } as const;
    }

    const existing = await tx.categoryRewardClaim.findUnique({
      where: { userId_category: { userId, category } },
      select: { id: true },
    });
    if (existing) return { kind: 'already_claimed' } as const;

    const metadata = COLLECTION_SET_REWARDS_BY_NAME.get(category);
    if (!metadata) return { kind: 'not_found' } as const;
    const reward = metadata.rewardCoins;
    const rewardTitle = metadata.rewardTitle;

    // The unique pair is the double-claim backstop: a concurrent claim
    // collides here instead of paying twice (handled as already_claimed
    // by the route's P2002 branch).
    await tx.categoryRewardClaim.create({
      data: { userId, category, reward },
    });
    // The title list is read, then written whole: two claims at once would lose a title. NO KEY,
    // because the claim row above already holds a key lock on the player: FOR UPDATE deadlocks.
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
    const player = await tx.user.findUnique({
      where: { id: userId },
      select: { coins: true, profileTitle: true, unlockedProfileTitles: true },
    });
    if (!player) return { kind: 'not_found' } as const;
    const updated = await tx.user.update({
      where: { id: userId },
      data: {
        coins: { increment: reward },
        coinReason: coinReason('collection_set', category),
        profileTitle: player.profileTitle ?? rewardTitle,
        unlockedProfileTitles: player.unlockedProfileTitles.includes(rewardTitle)
          ? player.unlockedProfileTitles
          : [...player.unlockedProfileTitles, rewardTitle],
      },
      select: { coins: true },
    });

    return { kind: 'ok', category, reward, coins: updated.coins, rewardTitle } as const;
  });
}
