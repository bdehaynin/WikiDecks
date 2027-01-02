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

import { randomUUID } from 'node:crypto';
import { wikipediaArticleUrl } from '@/lib/card-details';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { sharedCollectionTag, rollCardVariant, type CardVariant } from '@/lib/cards/variants';
import { computePower, RARITY_LABELS, RARITY_SLUGS, type RarityTier } from '@/lib/scoring';
import { TRADE_PENDING } from '../trades';
import { hasBattleLockedCopy, lockUserCardRows } from './battle-copy-lock';
import type { prisma } from '@/lib/prisma';
import { steadyTransaction } from '@/lib/server/steady-transaction';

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
  /** The new copy itself, so the page can add it without reading the collection again. */
  userCardId: string;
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
 * One uniformly random card id of `rarity` carrying `tag`, without loading
 * the pool. The full catalogue has over 160,000 Super Rares, and reading
 * them all (with their article text) ran a Rare trade-up past its
 * transaction timeout in Production.
 *
 * The pack-draw slot table maps a random rank straight to a card (triggers
 * keep one dense slot per card and rarity). The draw tries a batch of random
 * slots and keeps the first card carrying the tag: each slot is a uniform
 * pick, so the first match is uniform over the tagged cards. Only when the
 * batch misses (a narrow tag, hence a small pool) does it count the tagged
 * cards through the indexed case-folded `categoryKeys`. Both paths keep the
 * exact, case-sensitive `categories` match the draw has always used.
 */
async function pickTaggedCardId(
  tx: Tx,
  rarity: RarityTier,
  tag: string,
  slots: number,
): Promise<string | null> {
  if (slots > 0) {
    const sample = Array.from({ length: TAGGED_SAMPLE_SLOTS }, () => randomSlot(slots));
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
    if (hit) return hit.id;
  }
  return randomCardIdWhere(tx, {
    rarity,
    categoryKeys: { has: tag.trim().toLowerCase() },
    categories: { has: tag },
  });
}

/** `count` uniformly random card ids of `rarity`, or null when the tier is empty. */
async function pickCardIds(
  tx: Tx,
  rarity: RarityTier,
  count: number,
  slots: number,
): Promise<string[] | null> {
  const wanted = Array.from({ length: count }, () => (slots > 0 ? randomSlot(slots) : -1));
  const rows =
    slots > 0 && count > 0
      ? await tx.packDrawSlot.findMany({
          where: { rarity, slot: { in: [...new Set(wanted)] } },
          select: { slot: true, cardId: true },
        })
      : [];
  const bySlot = new Map(rows.map((row) => [row.slot, row.cardId]));
  const ids: string[] = [];
  for (const slot of wanted) {
    // A database without slot rows (pushed, never migrated) still draws.
    const id = bySlot.get(slot) ?? (await randomCardIdWhere(tx, { rarity }));
    if (!id) return null;
    ids.push(id);
  }
  return ids;
}

function randomSlot(slots: number): number {
  return Math.floor(Math.random() * slots);
}

interface LoadedCopy {
  id: string;
  userId: string;
  inAuction: boolean;
  isFavorite: boolean;
  card: { rarity: RarityTier; categories: string[] };
}

interface Craft {
  reward: CraftedReward;
  inheritedTag: string | null;
}

/**
 * Every group's draw + grant inside an open transaction. Never deletes, and
 * grants nothing when any group finds the pool empty (null).
 *
 * The groups share their reads and their insert: a bulk trade-up of 400
 * Commons is 100 crafts, and five round trips for each kept the player
 * waiting for 500 of them.
 */
async function craftRewards(tx: Tx, groups: LoadedCopy[][]): Promise<Craft[] | null> {
  const toTier = nextCraftTier(groups[0]?.[0]?.card.rarity as RarityTier);
  const userId = groups[0]?.[0]?.userId;
  if (!toTier || !userId) return null;

  const counter = await tx.packDrawCounter.findUnique({
    where: { rarity: toTier },
    select: { nextSlot: true },
  });
  const slots = counter?.nextSlot ?? 0;

  const draws: Array<{ cardId: string | null; tag: string | null }> = [];
  for (const group of groups) {
    const tag = sharedCollectionTag(group.map((copy) => copy.card.categories));
    const cardId = tag ? await pickTaggedCardId(tx, toTier, tag, slots) : null;
    draws.push({ cardId, tag: cardId ? tag : null });
  }
  const untagged = draws.filter((draw) => draw.cardId === null);
  const picked = await pickCardIds(tx, toTier, untagged.length, slots);
  if (!picked) return null;
  untagged.forEach((draw, index) => (draw.cardId = picked[index] as string));

  const cardIds = [...new Set(draws.map((draw) => draw.cardId as string))];
  const cards = await tx.card.findMany({ where: { id: { in: cardIds } }, select: REWARD_SELECT });
  const copies = await tx.userCard.findMany({
    where: { userId, cardId: { in: cardIds } },
    select: { cardId: true },
    distinct: ['cardId'],
  });
  const cardById = new Map(cards.map((card) => [card.id, card]));
  const owned = new Set(copies.map((copy) => copy.cardId));

  const crafts: Craft[] = [];
  for (const draw of draws) {
    const card = cardById.get(draw.cardId as string);
    if (!card) return null;
    const newToCollection = !owned.has(card.id);
    // The same card drawn twice in one batch is new only the first time.
    owned.add(card.id);
    crafts.push({
      reward: toReward(card, rollCardVariant(toTier, Math.random), newToCollection),
      inheritedTag: draw.tag,
    });
  }
  await tx.userCard.createMany({
    data: crafts.map(({ reward }) => ({
      id: reward.userCardId,
      userId,
      cardId: reward.id,
      isFullArt: false,
      isShiny: reward.variant.isShiny,
    })),
  });
  return crafts;
}

type RewardCard = Omit<
  CraftedReward,
  'rarityLabel' | 'raritySlug' | 'power' | 'variant' | 'newToCollection' | 'userCardId' | 'pageUrl'
> & { customImageUrl: string | null; pageUrl: string | null };

function toReward(card: RewardCard, variant: CardVariant, newToCollection: boolean): CraftedReward {
  const art = resolveCardImage({
    wikiTitle: card.wikiTitle,
    customImageUrl: card.customImageUrl,
    imageUrl: card.imageUrl,
  });
  return {
    id: card.id,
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
    categories: card.categories,
    variant,
    newToCollection,
    userCardId: randomUUID(),
  };
}

/**
 * The default 5 seconds are too short: groups that share a topic draw one after the other, and
 * a single draw can have to count the cards of a wide category.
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
    return await steadyTransaction(async (tx) => {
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

      // Only pool exhaustion can still land here (the ceiling and the
      // uniform-tier checks ran before the delete above). Throw rather
      // than return: a returned value commits the delete above, which
      // would eat the inputs without paying out.
      const crafted = (await craftRewards(tx, [guard.copies]))?.[0];
      if (!crafted) throw new CraftExhausted();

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
    return await steadyTransaction(async (tx) => {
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
      // commit the delete above and eat every group's inputs.
      const crafts = await craftRewards(tx, groups);
      if (!crafts) throw new CraftExhausted();

      return { kind: 'ok', crafts, consumedCount: userCardIds.length } as const;
    }, TRADE_UP_TIME);
  } catch (error) {
    if (error instanceof CraftExhausted) return { kind: 'exhausted' } as const;
    throw error;
  }
}
