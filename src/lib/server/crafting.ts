/** Trade-up rewards are prepared outside the inventory transaction. Inputs are
 * locked and revalidated before an atomic exchange; unavailable rewards never
 * consume cards. Indexed draws use the entire next-rarity pool, without raw
 * Wikipedia maintenance-category restrictions. */
import { randomInt } from 'node:crypto';
import { getActiveSourceIndex, sampleSourceIndexArticle } from './catalogue-source-index';
import { getOrCreateWikiCard } from './wiki-card-resolver';
import { prisma } from '@/lib/prisma';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { rollCardVariant, type CardVariant } from '@/lib/cards/variants';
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
  if (ids.length !== userCardIds.length || ids.length === 0)
    return { ok: false, reason: 'IDS_REQUIRED' };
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
}

export type TradeUpResult =
  | {
      kind: 'ok';
      reward: CraftedReward;
      consumedCount: number;
      /** Always null for global indexed draws; retained for response compatibility. */
      inheritedTag: string | null;
    }
  | { kind: 'not_found' }
  | { kind: 'not_owned' }
  | { kind: 'mixed_rarity' }
  | { kind: 'no_higher_tier' }
  | { kind: 'wrong_count'; expected: number; actual: number }
  | { kind: 'locked'; reason: 'IN_AUCTION' | 'IN_TRADE' | 'IN_BATTLE' | 'FAVORITE' }
  | { kind: 'exhausted' }
  | { kind: 'too_large'; maxCrafts: number };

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
  | { kind: 'locked'; reason: 'IN_AUCTION' | 'IN_TRADE' | 'IN_BATTLE' | 'FAVORITE' }
  | { kind: 'exhausted' }
  | { kind: 'too_large'; maxCrafts: number };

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
  if (ids.length !== userCardIds.length || ids.length === 0) return { ok: false, reason: 'EMPTY' };
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'DUPLICATE_IDS' };
  return { ok: true, ids };
}

// Interactive-transaction client: same model delegates as `prisma`, minus
// the transaction entry points. Keeps the group helpers typed without
// importing generated internals.
type Tx = Pick<
  typeof prisma,
  'userCard' | 'auction' | 'tradeCard' | '$queryRaw' | 'tacticalDuel' | 'roomMember'
>;

interface LoadedCopy {
  id: string;
  userId: string;
  inAuction: boolean;
  isFavorite: boolean;
  card: { rarity: RarityTier };
}

export const MAX_TRADE_UP_CRAFTS = 5;

/** No user inventory changes here. A failed upstream request fails closed. */
async function prepareReward(toTier: RarityTier): Promise<CraftedReward | null> {
  const cardSelect = {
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
  let picked;
  const source = await getActiveSourceIndex();
  if (source) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const article = await sampleSourceIndexArticle(toTier);
      if (!article) continue;
      const resolved = await getOrCreateWikiCard(article.wikiTitle);
      // A redirect or unavailable article must never substitute a different draw.
      if (
        resolved.kind === 'ok' &&
        resolved.card.rarity === toTier &&
        resolved.card.wikiTitle === article.wikiTitle
      ) {
        picked = { ...resolved.card, customImageUrl: null };
        break;
      }
    }
  } else {
    // Legacy/local databases without an index retain the global stored pool.
    const candidates = await prisma.card.findMany({
      where: { rarity: toTier },
      select: cardSelect,
    });
    if (candidates.length) picked = candidates[randomInt(candidates.length)];
  }
  if (!picked) return null;
  const variant = rollCardVariant(toTier, Math.random);
  const art = resolveCardImage(picked);
  return {
    id: picked.id,
    wikiTitle: picked.wikiTitle,
    displayTitle: picked.displayTitle,
    snippet: picked.snippet,
    extract: picked.extract,
    imageUrl: art.url,
    pageUrl:
      picked.pageUrl ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(picked.wikiTitle)}`,
    rarity: picked.rarity,
    rarityLabel: RARITY_LABELS[picked.rarity],
    raritySlug: RARITY_SLUGS[picked.rarity],
    atk: picked.atk,
    def: picked.def,
    power: computePower(picked.atk, picked.def, picked.rarity),
    pageviews: picked.pageviews,
    categories: picked.categories,
    variant,
  };
}

async function loadAndGuard(
  tx: Tx,
  userId: string,
  userCardIds: string[],
): Promise<
  { ok: true; copies: LoadedCopy[] } | { ok: false; result: Exclude<TradeUpResult, { kind: 'ok' }> }
> {
  if (!userCardIds.length || new Set(userCardIds).size !== userCardIds.length)
    return { ok: false, result: { kind: 'wrong_count', expected: 4, actual: userCardIds.length } };
  await lockUserCardRows(tx, userCardIds);
  const copies = (await tx.userCard.findMany({
    where: { id: { in: userCardIds } },
    select: {
      id: true,
      userId: true,
      inAuction: true,
      isFavorite: true,
      card: { select: { rarity: true } },
    },
  })) as LoadedCopy[];
  if (copies.length !== userCardIds.length)
    return { ok: false, result: { kind: 'not_found' } as const };
  if (copies.some((copy) => copy.userId !== userId))
    return { ok: false, result: { kind: 'not_owned' } as const };
  if (copies.some((copy) => copy.isFavorite))
    return { ok: false, result: { kind: 'locked', reason: 'FAVORITE' } };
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

/** Validate under locks both before preparation and at the actual exchange. */
async function exchange(userId: string, ids: string[], bulk: boolean): Promise<TradeUpBulkResult> {
  if (ids.length > MAX_TRADE_UP_CRAFTS * 25)
    return { kind: 'too_large', maxCrafts: MAX_TRADE_UP_CRAFTS };
  const inspect = async (tx: Tx) => {
    const guard = await loadAndGuard(tx, userId, ids);
    if (!guard.ok) return guard;
    const tiers = new Set(guard.copies.map((copy) => copy.card.rarity));
    if (tiers.size !== 1) return { ok: false, result: { kind: 'mixed_rarity' } } as const;
    const tier = guard.copies[0]!.card.rarity;
    const required = tradeUpInputCount(tier);
    if (required === null) return { ok: false, result: { kind: 'no_higher_tier' } } as const;
    if (bulk ? ids.length % required !== 0 : ids.length !== required)
      return {
        ok: false,
        result: { kind: 'wrong_count', expected: required, actual: ids.length },
      } as const;
    const count = ids.length / required;
    if (count > MAX_TRADE_UP_CRAFTS)
      return { ok: false, result: { kind: 'too_large', maxCrafts: MAX_TRADE_UP_CRAFTS } } as const;
    return { ok: true, tier, count } as const;
  };
  const plan = await prisma.$transaction(inspect);
  if (!plan.ok) return plan.result;
  const rewards: CraftedReward[] = [];
  try {
    for (let i = 0; i < plan.count; i += 1) {
      const reward = await prepareReward(nextCraftTier(plan.tier)!);
      if (!reward) return { kind: 'exhausted' };
      rewards.push(reward);
    }
  } catch {
    return { kind: 'exhausted' };
  }
  return prisma.$transaction(async (tx) => {
    const current = await inspect(tx);
    if (!current.ok) return current.result;
    if (current.tier !== plan.tier) return { kind: 'mixed_rarity' } as const;
    const deleted = await tx.userCard.deleteMany({ where: { id: { in: ids } } });
    if (deleted.count !== ids.length) throw new Error('Trade-up input changed during exchange');
    for (const reward of rewards) {
      await tx.userCard.create({
        data: {
          userId,
          cardId: reward.id,
          isFullArt: reward.variant.isFullArt,
          isShiny: reward.variant.isShiny,
        },
      });
    }
    return {
      kind: 'ok',
      crafts: rewards.map((reward) => ({ reward, inheritedTag: null })),
      consumedCount: ids.length,
    } as const;
  });
}

export async function tradeUp(userId: string, userCardIds: string[]): Promise<TradeUpResult> {
  const result = await exchange(userId, userCardIds, false);
  if (result.kind !== 'ok') return result;
  return { kind: 'ok', ...result.crafts[0]!, consumedCount: result.consumedCount };
}

export async function tradeUpBulk(
  userId: string,
  userCardIds: string[],
): Promise<TradeUpBulkResult> {
  return exchange(userId, userCardIds, true);
}
