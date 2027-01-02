/**
 * lib/server/cosmetics.ts
 * ---------------------------------------------------------------------------
 * Cosmetics catalogue, ownership and equipping.
 *
 * Split for testability: `resolveEquip` and `validateEquipInput` are pure
 * (ownership + slot + PRO rules with no I/O), while `getCosmeticsFor`,
 * `buyCosmetic` and `equipCosmetic` own the transactions. Free defaults
 * (price 0/0) are implicitly owned - no rows needed - so unequipped callers
 * always have something to render.
 *
 * Coin purchases are atomic (`UPDATE ... WHERE coins >= price` + grant in
 * one transaction). Real-money purchases mint a Stripe Checkout Session and
 * grant on webhook receipt (`kind: 'cosmetic'`), idempotent on the unique
 * ownership pair exactly like coin and pack purchases.
 */

import { coinReason } from '@/lib/coin-ledger';
import { prisma } from '@/lib/prisma';
import { isProTier } from '@/lib/pro';
import { purchaseLock as defaultPurchaseLock, type PurchaseLock } from '@/lib/purchases';
import { steadyTransaction } from '@/lib/server/steady-transaction';

export type CosmeticSlot = 'mat' | 'room';

export interface CosmeticItemView {
  id: string;
  type: string;
  slot: CosmeticSlot | null;
  name: string;
  description: string;
  cssClass: string;
  priceCoins: number | null;
  priceCents: number | null;
  isProExclusive: boolean;
  owned: boolean;
}

export interface CosmeticsState {
  items: CosmeticItemView[];
  equipped: { matId: string | null; roomBgId: string | null };
}

function toSlot(type: string): CosmeticSlot | null {
  if (type === 'MAT') return 'mat';
  if (type === 'ROOM_BG') return 'room';
  return null;
}

/** Free catalogue rows (both prices empty/zero) need no purchase. */
export function isFreeItem(item: Pick<CosmeticItemView, 'priceCoins' | 'priceCents'>): boolean {
  return (item.priceCoins ?? 0) <= 0 && (item.priceCents ?? 0) <= 0;
}

export async function getCosmeticsFor(userId: string | null): Promise<CosmeticsState> {
  const items = await prisma.cosmeticItem.findMany({ orderBy: [{ type: 'asc' }, { name: 'asc' }] });

  if (!userId) {
    return {
      items: items.map((item) => ({ ...item, slot: toSlot(item.type), owned: isFreeItem(item) })),
      equipped: { matId: null, roomBgId: null },
    };
  }

  const [owned, user] = await Promise.all([
    prisma.userCosmetic.findMany({ where: { userId }, select: { cosmeticId: true } }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { equippedMatId: true, equippedRoomBgId: true },
    }),
  ]);
  if (!user) {
    return {
      items: items.map((item) => ({ ...item, slot: toSlot(item.type), owned: isFreeItem(item) })),
      equipped: { matId: null, roomBgId: null },
    };
  }

  const ownedIds = new Set(owned.map((row) => row.cosmeticId));
  return {
    items: items.map((item) => ({
      ...item,
      slot: toSlot(item.type),
      owned: ownedIds.has(item.id) || isFreeItem(item),
    })),
    equipped: { matId: user.equippedMatId, roomBgId: user.equippedRoomBgId },
  };
}

export type EquipInvalidReason = 'SLOT_REQUIRED' | 'COSMETIC_REQUIRED';

export function validateEquipInput(body: {
  slot?: unknown;
  cosmeticId?: unknown;
}):
  { ok: true; slot: CosmeticSlot; cosmeticId: string } | { ok: false; reason: EquipInvalidReason } {
  const slot = body.slot === 'mat' || body.slot === 'room' ? body.slot : null;
  if (!slot) return { ok: false, reason: 'SLOT_REQUIRED' };
  const cosmeticId =
    typeof body.cosmeticId === 'string' && body.cosmeticId.trim() !== '' ? body.cosmeticId : '';
  if (!cosmeticId) return { ok: false, reason: 'COSMETIC_REQUIRED' };
  return { ok: true, slot, cosmeticId };
}

export type EquipDecision =
  | { ok: true }
  | { ok: false; reason: 'UNKNOWN_ITEM' | 'WRONG_SLOT' | 'NOT_OWNED' | 'PRO_REQUIRED' };

/**
 * Pure ownership/slot/PRO check shared by the route and the tests. Free
 * defaults pass without rows; PRO exclusives need a live subscription even
 * when the row exists (a lapsed member keeps the row but loses the equip).
 */
export function resolveEquip(
  item: CosmeticItemView | null,
  slot: CosmeticSlot,
  isPro: boolean,
): EquipDecision {
  if (!item) return { ok: false, reason: 'UNKNOWN_ITEM' };
  if (item.slot !== slot) return { ok: false, reason: 'WRONG_SLOT' };
  if (item.isProExclusive && !isPro) return { ok: false, reason: 'PRO_REQUIRED' };
  // Free defaults need no ownership row; everything else must be bought.
  if (!item.owned && !isFreeItem(item)) return { ok: false, reason: 'NOT_OWNED' };
  return { ok: true };
}

export type EquipResult =
  | { kind: 'ok'; slot: CosmeticSlot; cosmeticId: string }
  | { kind: 'not_found' }
  | { kind: 'unknown_item' }
  | { kind: 'wrong_slot' }
  | { kind: 'not_owned' }
  | { kind: 'pro_required' };

export async function equipCosmetic(
  userId: string,
  slot: CosmeticSlot,
  cosmeticId: string,
): Promise<EquipResult> {
  const state = await getCosmeticsFor(userId);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { subscriptionTier: true, subscriptionExpiresAt: true },
  });
  if (!user) return { kind: 'not_found' } as const;

  const decision = resolveEquip(
    state.items.find((item) => item.id === cosmeticId) ?? null,
    slot,
    isProTier(user.subscriptionTier, user.subscriptionExpiresAt),
  );
  if (!decision.ok) {
    switch (decision.reason) {
      case 'UNKNOWN_ITEM':
        return { kind: 'unknown_item' } as const;
      case 'WRONG_SLOT':
        return { kind: 'wrong_slot' } as const;
      case 'NOT_OWNED':
        return { kind: 'not_owned' } as const;
      case 'PRO_REQUIRED':
        return { kind: 'pro_required' } as const;
    }
  }

  await prisma.user.update({
    where: { id: userId },
    data: slot === 'mat' ? { equippedMatId: cosmeticId } : { equippedRoomBgId: cosmeticId },
  });
  return { kind: 'ok', slot, cosmeticId } as const;
}

export type BuyResult =
  | { kind: 'ok'; cosmeticId: string; coinsRemaining: number }
  | { kind: 'stripe'; sessionId: string; url: string | null }
  | { kind: 'not_found' }
  | { kind: 'unknown_item' }
  | { kind: 'already_owned' }
  | { kind: 'pro_required' }
  | { kind: 'insufficient'; required: number }
  | { kind: 'unpriced' }
  | { kind: 'payments_unavailable'; message: string; code?: PurchaseLock['code'] };

/**
 * Buy with coins (atomic deduct + grant), or mint a Stripe session for
 * real-money items (grant lands via webhook). Free items grant outright.
 */
export async function buyCosmetic(
  userId: string,
  cosmeticId: string,
  createStripeSession: (item: {
    id: string;
    name: string;
    priceCents: number;
  }) => Promise<{ sessionId: string; url: string | null }>,
  /** Why real-money items can't be bought by this request; coin items ignore it. */
  purchaseLock: PurchaseLock | null = defaultPurchaseLock(false),
): Promise<BuyResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { subscriptionTier: true, subscriptionExpiresAt: true },
  });
  if (!user) return { kind: 'not_found' } as const;

  const item = await prisma.cosmeticItem.findUnique({ where: { id: cosmeticId } });
  if (!item) return { kind: 'unknown_item' } as const;
  if (item.isProExclusive && !isProTier(user.subscriptionTier, user.subscriptionExpiresAt)) {
    return { kind: 'pro_required' } as const;
  }

  const owned = await prisma.userCosmetic.findUnique({
    where: { userId_cosmeticId: { userId, cosmeticId } },
    select: { id: true },
  });
  if (owned) return { kind: 'already_owned' } as const;

  // Coin path (free items deduct 0 - the guard still holds).
  if (item.priceCoins !== null && item.priceCoins !== undefined) {
    const price = Math.max(0, Math.floor(item.priceCoins));
    let coinsRemaining: number | null;
    try {
      coinsRemaining = await steadyTransaction(async (tx) => {
        const debited = await tx.user.updateMany({
          where: { id: userId, coins: { gte: price } },
          data: { coins: { decrement: price }, coinReason: coinReason('cosmetic', cosmeticId) },
        });
        if (debited.count === 0) return null;
        await tx.userCosmetic.create({ data: { userId, cosmeticId } });
        const after = await tx.user.findUnique({ where: { id: userId }, select: { coins: true } });
        return after?.coins ?? 0;
      });
    } catch (error) {
      // Bought twice at once: the first one won, and this one charged nothing.
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002')
        return { kind: 'already_owned' } as const;
      throw error;
    }
    if (coinsRemaining === null) return { kind: 'insufficient', required: price } as const;
    return { kind: 'ok', cosmeticId, coinsRemaining } as const;
  }

  // Real-money path.
  if (item.priceCents !== null && item.priceCents !== undefined && item.priceCents > 0) {
    if (purchaseLock) {
      return {
        kind: 'payments_unavailable',
        message: purchaseLock.message,
        code: purchaseLock.code,
      } as const;
    }
    try {
      const session = await createStripeSession({
        id: item.id,
        name: item.name,
        priceCents: item.priceCents,
      });
      return { kind: 'stripe', sessionId: session.sessionId, url: session.url } as const;
    } catch (error) {
      return {
        kind: 'payments_unavailable',
        message: error instanceof Error ? error.message : 'Payments are not configured.',
      } as const;
    }
  }

  return { kind: 'unpriced' } as const;
}
