/**
 * lib/server/crafting.ts
 * ---------------------------------------------------------------------------
 * Trade-up crafting: N copies of one rarity become 1 copy of the next, with
 * the price scaling by tier - 4 Commons to Uncommon, 6 Uncommons to Rare,
 * 10 Rares to Super Rare, 15 Super Rares to Ultra Rare, and 25 Ultra Rares
 * to Legendary.
 *
 * One Prisma transaction: validate the inputs (owned, uniform rarity, unlocked,
 * exact tier count, rarity has a successor), pick the result, delete the
 * inputs, grant the result with freshly rolled variants. Deleting first and
 * granting inside the same transaction keeps the collection consistent - a
 * crash mid-craft never eats cards without paying out.
 *
 * ## Collection inheritance
 *
 * When every input shares a category tag (`sharedCollectionTag`), the result
 * is drawn from target-rarity cards carrying that tag; otherwise from the
 * global target-rarity pool. Owned cards stay eligible - the craft mints
 * another instance - so only a truly empty pool reports `exhausted`. A
 * shared tag whose pool is empty falls back to the global pool rather than
 * failing: the player still earned a card.
 */

import { wikipediaArticleUrl } from '@/lib/card-details';
import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { sharedCollectionTag, rollCardVariant, type CardVariant } from '@/lib/cards/variants';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { TRADE_PENDING } from '../trades';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';

/**
 * Copies consumed per craft, by input tier - the full six-rung ladder, with
 * Uncommon priced at 6 between the 4-copy Common step and the 10-copy Rare
 * step. Legendary has no successor, so it carries null instead of a price.
 */
export const TRADE_UP_INPUT_COUNTS: Readonly<Record<RarityTier, number | null>> = {
  COMMON: 4,
  PC: 6,
  RARE: 10,
  SUPER_RARE: 15,
  ULTRA_RARE: 25,
  LEGENDARY: null,
} as const;

/** Copies one craft of `tier` consumes, or null at the ceiling. */
export function tradeUpInputCount(tier: RarityTier): number | null {
  return TRADE_UP_INPUT_COUNTS[tier] ?? null;
}

/** Successor tier per input tier; LEGENDARY has no successor. */
export const TRADE_UP_SUCCESSORS: Readonly<Record<RarityTier, RarityTier | null>> = {
  COMMON: 'PC',
  PC: 'RARE',
  RARE: 'SUPER_RARE',
  SUPER_RARE: 'ULTRA_RARE',
  ULTRA_RARE: 'LEGENDARY',
  LEGENDARY: null,
} as const;

/** Next tier up, or null when the tier is the ceiling. */
export function nextCraftTier(tier: RarityTier): RarityTier | null {
  return TRADE_UP_SUCCESSORS[tier] ?? null;
}

/**
 * Thrown inside a craft transaction when the reward pool comes up empty
 * after the inputs are already deleted. `$transaction` only rolls back on a
 * thrown error, not a returned `{ ok: false }` value, so the exhaustion
 * check must throw here to undo the delete - see `tradeUp`/`tradeUpBulk`.
 */
class CraftExhausted extends Error {
  constructor() {
    super('CRAFT_EXHAUSTED');
  }
}

export type TradeUpInvalidReason = 'IDS_REQUIRED' | 'DUPLICATE_IDS';

/**
 * Shape validation only: the exact count depends on the inputs' tier, which
 * is only known after loading them, so the count is enforced inside the
 * transaction (`wrong_count`) rather than here.
 */
export function validateTradeUpInput(
  userCardIds: unknown,
): { ok: true; ids: string[] } | { ok: false; reason: TradeUpInvalidReason } {
  if (!Array.isArray(userCardIds) || userCardIds.length === 0) {
    return { ok: false, reason: 'IDS_REQUIRED' };
  }
  const ids = userCardIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  if (ids.length === 0) return { ok: false, reason: 'IDS_REQUIRED' };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'DUPLICATE_IDS' };
  return { ok: true, ids };
}

export interface CraftedReward {
  id: string;
  wikiTitle: string;
  displayTitle: string;
  snippet: string;
  extract: string;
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
  /** The player owned no copy of this card before the trade. */
  newToCollection: boolean;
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
  | { kind: 'wrong_count'; expected: number; actual: number }
  | { kind: 'locked'; reason: 'IN_AUCTION' | 'IN_TRADE' | 'IN_BATTLE' | 'FAVORITE' | 'SHOWCASE' }
  | { kind: 'exhausted' };

export type TradeUpBulkResult =
  | {
      kind: 'ok';
      crafts: Array<{ reward: CraftedReward; inheritedTag: string | null }>;
      consumedCount: number;
    }
  | { kind: 'not_found' }
  | { kind: 'not_owned' }
  | { kind: 'mixed_rarity' }
  | { kind: 'no_higher_tier' }
  | { kind: 'wrong_count'; expected: number; actual: number }
  | { kind: 'locked'; reason: 'IN_AUCTION' | 'IN_TRADE' | 'IN_BATTLE' | 'FAVORITE' | 'SHOWCASE' }
  | { kind: 'exhausted' };

/**
 * Shape validation only: bulk batches must share one tier, whose price is
 * only known after loading, so the multiple-of-tier-count check lives in
 * the transaction (`wrong_count`) rather than here.
 */
export function validateBulkTradeUpInput(
  userCardIds: unknown,
): { ok: true; ids: string[] } | { ok: false; reason: 'IDS_REQUIRED' | 'DUPLICATE_IDS' | 'EMPTY' } {
  if (!Array.isArray(userCardIds) || userCardIds.length === 0) {
    return { ok: false, reason: 'IDS_REQUIRED' };
  }
  const ids = userCardIds.filter((id): id is string => typeof id === 'string' && id.trim() !== '');
  if (ids.length === 0) return { ok: false, reason: 'EMPTY' };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'DUPLICATE_IDS' };
  return { ok: true, ids };
}

// Interactive-transaction client: same model delegates as `prisma`, minus
// the transaction entry points. Keeps the group helpers typed without
// importing generated internals.
type Tx = Pick<
  typeof prisma,
  | 'user'
  | 'userCard'
  | 'auction'
  | 'tradeCard'
  | 'card'
  | 'packDrawCounter'
  | 'packDrawSlot'
  | '$queryRaw'
  | 'tacticalDuel'
  | 'roomMember'
>;

const REWARD_SELECT = {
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
  categories: true,
} as const;

/** A uniformly random id among the cards matching `where`, or null. */
async function randomCardIdWhere(
  tx: Tx,
  where: { rarity: RarityTier; categoryKeys?: { has: string }; categories?: { has: string } },
): Promise<string | null> {
  const count = await tx.card.count({ where });
  if (count === 0) return null;
  const row = await tx.card.findFirst({
    where,
    orderBy: { id: 'asc' },
    skip: Math.floor(Math.random() * count),
    select: { id: true },
  });
  return row?.id ?? null;
}

/** Random slots tried at once before a tagged draw counts its whole pool. */
const TAGGED_SAMPLE_SLOTS = 64;

/**
 * One uniformly random card of `rarity`, carrying `tag` when given, without
 * loading the pool. The full catalogue has over 160,000 Super Rares, and
 * reading them all (with their article text) ran a Rare trade-up past its
 * transaction timeout in Production.
 *
 * The pack-draw slot table maps a random rank straight to a card (triggers
 * keep one dense slot per card and rarity). A tagged draw tries a batch of
 * random slots and keeps the first card carrying the tag: each slot is a
 * uniform pick, so the first match is uniform over the tagged cards. Only
 * when the batch misses (a narrow tag, hence a small pool) does it count
 * the tagged cards through the indexed case-folded `categoryKeys`. Both
 * paths keep the exact, case-sensitive `categories` match the draw has
 * always used.
 */
async function pickRewardCard(tx: Tx, rarity: RarityTier, tag: string | null) {
  const counter = await tx.packDrawCounter.findUnique({
    where: { rarity },
    select: { nextSlot: true },
  });
  const slots = counter?.nextSlot ?? 0;
  const randomSlot = () => Math.floor(Math.random() * slots);
  let id: string | null = null;
  if (tag) {
    if (slots > 0) {
      const sample = Array.from({ length: TAGGED_SAMPLE_SLOTS }, randomSlot);
      const [hit] = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT draw_slot."cardId" AS id
        FROM unnest(${sample}::integer[]) WITH ORDINALITY AS pick(slot, n)
        JOIN "pack_draw_slots" draw_slot
          ON draw_slot.rarity = ${rarity}::"Rarity" AND draw_slot.slot = pick.slot
        JOIN "cards" card ON card.id = draw_slot."cardId"
        WHERE ${tag} = ANY(card.categories)
        ORDER BY pick.n
        LIMIT 1
      `;
      id = hit?.id ?? null;
    }
    id ??= await randomCardIdWhere(tx, {
      rarity,
      categoryKeys: { has: tag.trim().toLowerCase() },
      categories: { has: tag },
    });
  } else {
    if (slots > 0) {
      const slot = await tx.packDrawSlot.findUnique({
        where: { rarity_slot: { rarity, slot: randomSlot() } },
        select: { cardId: true },
      });
      id = slot?.cardId ?? null;
    }
    // A database without slot rows (pushed, never migrated) still draws.
    id ??= await randomCardIdWhere(tx, { rarity });
  }
  return id ? tx.card.findUnique({ where: { id }, select: REWARD_SELECT }) : null;
}

interface LoadedCopy {
  id: string;
  userId: string;
  inAuction: boolean;
  isFavorite: boolean;
  card: { rarity: RarityTier; categories: string[] };
}

/** One group's draw + grant inside an open transaction. Never deletes. */
async function craftGroupReward(
  tx: Tx,
  group: LoadedCopy[],
): Promise<
  | { ok: true; reward: CraftedReward; inheritedTag: string | null }
  | { ok: false; reason: 'no_higher_tier' | 'exhausted' }
> {
  const fromTier = group[0]?.card.rarity as RarityTier;
  const toTier = nextCraftTier(fromTier);
  if (!toTier) return { ok: false, reason: 'no_higher_tier' };

  const inheritedTag = sharedCollectionTag(group.map((copy) => copy.card.categories));

  let picked = inheritedTag ? await pickRewardCard(tx, toTier, inheritedTag) : null;
  const effectiveTag = picked ? inheritedTag : null;
  picked ??= await pickRewardCard(tx, toTier, null);
  if (!picked) return { ok: false, reason: 'exhausted' };
  const variant = rollCardVariant(toTier, Math.random);
  const userId = group[0]?.userId as string;
  const owned = await tx.userCard.findFirst({
    where: { userId, cardId: picked.id },
    select: { id: true },
  });
  await tx.userCard.create({
    data: {
      userId,
      cardId: picked.id,
      isFullArt: false,
      isShiny: variant.isShiny,
    },
  });

  const art = resolveCardImage({
    wikiTitle: picked.wikiTitle,
    customImageUrl: picked.customImageUrl,
    imageUrl: picked.imageUrl,
  });

  return {
    ok: true,
    reward: {
      id: picked.id,
      wikiTitle: picked.wikiTitle,
      displayTitle: picked.displayTitle,
      snippet: picked.snippet,
      extract: picked.extract,
      imageUrl: art.url,
      pageUrl: picked.pageUrl ?? wikipediaArticleUrl(picked.wikiTitle),
      rarity: picked.rarity,
      rarityLabel: RARITY_LABELS[picked.rarity],
      raritySlug: RARITY_SLUGS[picked.rarity],
      atk: picked.atk,
      def: picked.def,
      power: computePower(picked.atk, picked.def, picked.rarity),
      pageviews: picked.pageviews,
      categories: picked.categories,
      variant,
      newToCollection: !owned,
    },
    inheritedTag: effectiveTag,
  };
}

/**
 * The default 5 seconds are too short: hundreds of crafts go one after the other, and a single
 * one can have to count the cards of a wide category.
 */
const TRADE_UP_TIME = { timeout: 30_000 };

async function loadAndGuard(
  tx: Tx,
  userId: string,
  userCardIds: string[],
): Promise<
  { ok: true; copies: LoadedCopy[] } | { ok: false; result: Exclude<TradeUpResult, { kind: 'ok' }> }
> {
  await lockUserCardRows(tx, userCardIds);
  const copies = (await tx.userCard.findMany({
    where: { id: { in: userCardIds } },
    select: {
      id: true,
      userId: true,
      inAuction: true,
      isFavorite: true,
      card: { select: { rarity: true, categories: true } },
    },
  })) as LoadedCopy[];
  if (copies.length !== userCardIds.length)
    return { ok: false, result: { kind: 'not_found' } as const };
  if (copies.some((copy) => copy.userId !== userId))
    return { ok: false, result: { kind: 'not_owned' } as const };
  if (copies.some((copy) => copy.isFavorite)) {
    return { ok: false, result: { kind: 'locked', reason: 'FAVORITE' } as const };
  }
  const owner = await tx.user.findUnique({
    where: { id: userId },
    select: { showcaseCards: true },
  });
  // It would leave a hole in the profile's showcase.
  if (owner?.showcaseCards.some((id) => userCardIds.includes(id))) {
    return { ok: false, result: { kind: 'locked', reason: 'SHOWCASE' } as const };
  }
  if (await hasBattleLockedCopy(tx, userCardIds)) {
    return { ok: false, result: { kind: 'locked', reason: 'IN_BATTLE' } as const };
  }
  if (copies.some((copy) => copy.inAuction)) {
    return { ok: false, result: { kind: 'locked', reason: 'IN_AUCTION' } as const };
  }
  const liveAuction = await tx.auction.findFirst({
    where: { userCardId: { in: userCardIds }, status: 'ACTIVE' },
    select: { id: true },
  });
  if (liveAuction) return { ok: false, result: { kind: 'locked', reason: 'IN_AUCTION' } as const };
  const pendingTrade = await tx.tradeCard.findFirst({
    where: { userCardId: { in: userCardIds }, trade: { status: TRADE_PENDING } },
    select: { id: true },
  });
  if (pendingTrade) return { ok: false, result: { kind: 'locked', reason: 'IN_TRADE' } as const };
  return { ok: true, copies };
}

export async function tradeUp(userId: string, userCardIds: string[]): Promise<TradeUpResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      const guard = await loadAndGuard(tx, userId, userCardIds);
      if (!guard.ok) return guard.result;

      const tiers = new Set(guard.copies.map((copy) => copy.card.rarity));
      if (tiers.size !== 1) return { kind: 'mixed_rarity' } as const;
      const fromTier = guard.copies[0]?.card.rarity as RarityTier;
      // Ceiling check before anything is deleted: Legendary inputs have no
      // successor, and the delete below cannot be undone on this path.
      const required = tradeUpInputCount(fromTier);
      if (required === null) {
        return { kind: 'no_higher_tier' } as const;
      }
      if (userCardIds.length !== required) {
        return { kind: 'wrong_count', expected: required, actual: userCardIds.length } as const;
      }

      await tx.userCard.deleteMany({ where: { id: { in: userCardIds } } });

      const crafted = await craftGroupReward(tx, guard.copies);
      if (!crafted.ok) {
        // Only pool exhaustion can still land here (the ceiling and the
        // uniform-tier checks ran before the delete above). Throw rather
        // than return: a returned value commits the delete above, which
        // would eat the inputs without paying out.
        throw new CraftExhausted();
      }

      return {
        kind: 'ok',
        reward: crafted.reward,
        consumedCount: userCardIds.length,
        inheritedTag: crafted.inheritedTag,
      } as const;
    }, TRADE_UP_TIME);
  } catch (error) {
    if (error instanceof CraftExhausted) return { kind: 'exhausted' } as const;
    throw error;
  }
}

/**
 * Bulk trade-up: whole same-tier groups craft in a single transaction.
 *
 * The batch must share one tier (the panel only ever sends one tier at a
 * time): the tier sets the group price, and the input count must be an
 * exact multiple of it. Groups chunk in input order; a mixed batch fails
 * with nothing consumed. All inputs are guarded up front, then deleted
 * together before any reward mints, so a mid-batch pool exhaustion cannot
 * eat cards without paying out.
 */
export async function tradeUpBulk(
  userId: string,
  userCardIds: string[],
): Promise<TradeUpBulkResult> {
  try {
    return await prisma.$transaction(async (tx) => {
      const guard = await loadAndGuard(tx, userId, userCardIds);
      if (!guard.ok) return guard.result;

      const tiers = new Set(guard.copies.map((copy) => copy.card.rarity));
      if (tiers.size !== 1) return { kind: 'mixed_rarity' } as const;
      const fromTier = guard.copies[0]?.card.rarity as RarityTier;
      const required = tradeUpInputCount(fromTier);
      if (required === null) {
        return { kind: 'no_higher_tier' } as const;
      }
      if (userCardIds.length % required !== 0) {
        return { kind: 'wrong_count', expected: required, actual: userCardIds.length } as const;
      }

      const byId = new Map(guard.copies.map((copy) => [copy.id, copy]));
      const groups: LoadedCopy[][] = [];
      for (let i = 0; i < userCardIds.length; i += required) {
        const group = userCardIds.slice(i, i + required).map((id) => byId.get(id));
        if (group.some((copy) => copy === undefined)) return { kind: 'not_found' } as const;
        groups.push(group as LoadedCopy[]);
      }

      await tx.userCard.deleteMany({ where: { id: { in: userCardIds } } });

      // Throw rather than return on exhaustion: a returned value would
      // commit the delete above and eat every group's inputs, including
      // groups that already crafted successfully in this batch.
      const crafts: Array<{ reward: CraftedReward; inheritedTag: string | null }> = [];
      for (const group of groups) {
        const crafted = await craftGroupReward(tx, group);
        if (!crafted.ok) throw new CraftExhausted();
        crafts.push({ reward: crafted.reward, inheritedTag: crafted.inheritedTag });
      }

      return { kind: 'ok', crafts, consumedCount: userCardIds.length } as const;
    }, TRADE_UP_TIME);
  } catch (error) {
    if (error instanceof CraftExhausted) return { kind: 'exhausted' } as const;
    throw error;
  }
}
