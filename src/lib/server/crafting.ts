/**
 * lib/server/crafting.ts
 * ---------------------------------------------------------------------------
 * Trade-up crafting: 5 copies of one tier become 1 copy of the next.
 *
 * One Prisma transaction: validate the inputs (owned, uniform tier, unlocked,
 * tier has a successor), pick the result, delete the inputs, grant the
 * result with freshly rolled variants. Deleting first and granting inside
 * the same transaction keeps the collection consistent — a crash mid-craft
 * never eats cards without paying out.
 *
 * ## Collection inheritance
 *
 * When every input shares a category tag (`sharedCollectionTag`), the result
 * is drawn from target-tier cards carrying that tag; otherwise from the
 * global target-tier pool. Already-owned candidates are excluded (the
 * unique `(userId, cardId)` constraint would reject them anyway) — an empty
 * pool reports `exhausted` instead of minting a duplicate. A shared tag
 * whose pool is empty falls back to the global pool rather than failing:
 * the player still earned a card.
 */

import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { sharedCollectionTag, rollCardVariant, type CardVariant } from '@/lib/cards/variants';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { TRADE_PENDING } from '../trades';

/** Copies consumed per craft. */
export const TRADE_UP_INPUT_COUNT = 5;

/** Successor tier per input tier; LEGENDARY+ has no successor. */
export const TRADE_UP_SUCCESSORS: Readonly<Record<RarityTier, RarityTier | null>> = {
  COMMON: 'PC',
  PC: 'RARE',
  RARE: 'SUPER_RARE',
  SUPER_RARE: 'ULTRA_RARE',
  ULTRA_RARE: 'LEGENDARY',
  LEGENDARY: null,
  LEGENDARY_PLUS: null,
} as const;

/** Next tier up, or null when the tier is the ceiling. */
export function nextCraftTier(tier: RarityTier): RarityTier | null {
  return TRADE_UP_SUCCESSORS[tier] ?? null;
}

export type TradeUpInvalidReason = 'IDS_REQUIRED' | 'WRONG_COUNT' | 'DUPLICATE_IDS';

export function validateTradeUpInput(
  userCardIds: unknown,
): { ok: true; ids: string[] } | { ok: false; reason: TradeUpInvalidReason } {
  if (!Array.isArray(userCardIds) || userCardIds.length === 0) {
    return { ok: false, reason: 'IDS_REQUIRED' };
  }
  const ids = userCardIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  if (ids.length !== TRADE_UP_INPUT_COUNT) return { ok: false, reason: 'WRONG_COUNT' };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'DUPLICATE_IDS' };
  return { ok: true, ids };
}

export interface CraftedReward {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  imageUrl: string | null;
  pageUrl: string;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  atk: number;
  def: number;
  power: number;
  pageviews: number;
  categories: string[];
  variant: CardVariant;
}

export type TradeUpResult =
  | {
      kind: 'ok';
      reward: CraftedReward;
      consumedCount: number;
      /** Shared tag that steered the draw, or null for the global pool. */
      inheritedTag: string | null;
    }
  | { kind: 'not_found' }
  | { kind: 'not_owned' }
  | { kind: 'mixed_rarity' }
  | { kind: 'no_higher_tier' }
  | { kind: 'locked'; reason: 'IN_AUCTION' | 'IN_TRADE' }
  | { kind: 'exhausted' };

export async function tradeUp(userId: string, userCardIds: string[]): Promise<TradeUpResult> {
  return prisma.$transaction(async (tx) => {
    const copies = await tx.userCard.findMany({
      where: { id: { in: userCardIds } },
      select: {
        id: true,
        userId: true,
        inAuction: true,
        card: { select: { rarity: true, categories: true } },
      },
    });
    if (copies.length !== userCardIds.length) return { kind: 'not_found' } as const;
    if (copies.some((copy) => copy.userId !== userId)) return { kind: 'not_owned' } as const;

    const tiers = new Set(copies.map((copy) => copy.card.rarity));
    if (tiers.size !== 1) return { kind: 'mixed_rarity' } as const;
    const fromTier = copies[0]?.card.rarity as RarityTier;
    const toTier = nextCraftTier(fromTier);
    if (!toTier) return { kind: 'no_higher_tier' } as const;

    if (copies.some((copy) => copy.inAuction)) {
      return { kind: 'locked', reason: 'IN_AUCTION' } as const;
    }
    const liveAuction = await tx.auction.findFirst({
      where: { userCardId: { in: userCardIds }, status: 'ACTIVE' },
      select: { id: true },
    });
    if (liveAuction) return { kind: 'locked', reason: 'IN_AUCTION' } as const;
    const pendingTrade = await tx.tradeCard.findFirst({
      where: { userCardId: { in: userCardIds }, trade: { status: TRADE_PENDING } },
      select: { id: true },
    });
    if (pendingTrade) return { kind: 'locked', reason: 'IN_TRADE' } as const;

    const inheritedTag = sharedCollectionTag(copies.map((copy) => copy.card.categories));

    const owned = await tx.userCard.findMany({
      where: { userId },
      select: { cardId: true },
    });
    const ownedIds = new Set(owned.map((row) => row.cardId));

    // Target pool: tagged when inheritance applies, else global. Owned
    // cards are excluded up front; an empty tagged pool falls back to
    // global rather than failing the craft.
    const poolWhere = { rarity: toTier as RarityTier };
    let pool = await tx.card.findMany({
      where: inheritedTag ? { ...poolWhere, categories: { has: inheritedTag } } : poolWhere,
      select: {
        id: true,
        wikiTitle: true,
        displayTitle: true,
        snippet: true,
        imageUrl: true,
        customImageUrl: true,
        pageUrl: true,
        rarity: true,
        atk: true,
        def: true,
        pageviews: true,
        categories: true,
      },
    });
    let candidates = pool.filter((card) => !ownedIds.has(card.id));
    let effectiveTag = inheritedTag;
    if (candidates.length === 0 && inheritedTag) {
      pool = await tx.card.findMany({
        where: poolWhere,
        select: {
          id: true,
          wikiTitle: true,
          displayTitle: true,
          snippet: true,
          imageUrl: true,
          customImageUrl: true,
          pageUrl: true,
          rarity: true,
          atk: true,
          def: true,
          pageviews: true,
          categories: true,
        },
      });
      candidates = pool.filter((card) => !ownedIds.has(card.id));
      effectiveTag = null;
    }
    if (candidates.length === 0) return { kind: 'exhausted' } as const;

    const picked = candidates[
      Math.floor(Math.random() * candidates.length)
    ] as (typeof candidates)[number];
    const variant = rollCardVariant(toTier, Math.random);

    await tx.userCard.deleteMany({ where: { id: { in: userCardIds } } });
    await tx.userCard.create({
      data: {
        userId,
        cardId: picked.id,
        isFullArt: variant.isFullArt,
        isShiny: variant.isShiny,
      },
    });

    const art = resolveCardImage({
      wikiTitle: picked.wikiTitle,
      customImageUrl: picked.customImageUrl,
      imageUrl: picked.imageUrl,
    });

    return {
      kind: 'ok',
      reward: {
        id: picked.id,
        wikiTitle: picked.wikiTitle,
        displayTitle: picked.displayTitle,
        snippet: picked.snippet,
        imageUrl: art.url,
        pageUrl:
          picked.pageUrl ?? `https://en.wikipedia.org/wiki/${picked.wikiTitle.replace(/ /g, '_')}`,
        rarity: picked.rarity,
        rarityLabel: RARITY_LABELS[picked.rarity],
        raritySlug: RARITY_SLUGS[picked.rarity],
        atk: picked.atk,
        def: picked.def,
        power: computePower(picked.atk, picked.def, picked.rarity),
        pageviews: picked.pageviews,
        categories: picked.categories,
        variant,
      },
      consumedCount: userCardIds.length,
      inheritedTag: effectiveTag,
    } as const;
  });
}
