/**
 * lib/server/payment-reversals.ts
 * ---------------------------------------------------------------------------
 * Takes back what a Stripe payment bought when the money goes back: a refund
 * (`charge.refunded`, possibly partial and repeated) or a dispute
 * (`charge.dispute.created`, always the whole charge).
 *
 * ## What is taken back
 *
 * - **Coins / pack recharges:** the share of the purchase matching the share
 *   of the charge refunded, rounded down in the player's favour. The balance
 *   never goes below zero; anything already spent is a *shortfall*.
 * - **Stripe-bought cosmetics:** removed (and unequipped) on a full refund or
 *   a dispute; a partial refund keeps the item.
 * - **PRO:** nothing here. Cancelling the subscription sends the usual
 *   `customer.subscription.*` events, which already revoke access.
 *
 * ## Holds
 *
 * A dispute, or a refund that could not be fully recovered, sets
 * `User.paymentHoldAt`, which blocks new Stripe checkouts until someone
 * clears it by hand.
 *
 * ## Idempotency
 *
 * Purchase rows keep a cumulative `coinsReversed` / `packsReversed` counter,
 * read under a row lock. Each delivery moves the counter to the target for
 * the charge's *current* refunded total, so redeliveries and out-of-order
 * partial refunds never take back twice.
 */

import { coinReason } from '@/lib/coin-ledger';
import { prisma } from '@/lib/prisma';
import { lockBoosterStock } from './booster-stock';
import { reverseProGift } from './pro-gifts';

export type ReversalReason = 'refund' | 'dispute';

/** Shown when a held account tries to start a Stripe checkout. */
export const PAYMENT_HOLD_MESSAGE =
  'Purchases are paused on this account while a payment issue is reviewed. Please contact support.';

/** Thrown from checkout builders when the account is on a payment hold. */
export class PaymentHoldError extends Error {
  constructor() {
    super(PAYMENT_HOLD_MESSAGE);
    this.name = 'PaymentHoldError';
  }
}

export interface ReversalOutcome {
  kind: 'coins' | 'packs' | 'cosmetic' | 'pro' | 'pro_gift' | 'none';
  userId: string | null;
  /** Coins or packs newly taken back by this delivery. */
  reversed: number;
  /** Part of `reversed` the balance could not cover (already spent). */
  shortfall: number;
  held: boolean;
}

const NOTHING: ReversalOutcome = {
  kind: 'none',
  userId: null,
  reversed: 0,
  shortfall: 0,
  held: false,
};

/** Share of the charge being taken back: all of it for a dispute. */
export function reversalFraction(
  charge: { amount: number; amount_refunded: number },
  reason: ReversalReason,
): number {
  if (reason === 'dispute') return 1;
  if (!(charge.amount > 0)) return 0;
  return Math.min(1, Math.max(0, charge.amount_refunded / charge.amount));
}

/** Units to have taken back in total for this fraction (rounded down). */
export function reversalTarget(total: number, fraction: number): number {
  // The epsilon keeps 0.3 * 10 from flooring to 2.
  return Math.min(total, Math.max(0, Math.floor(total * fraction + 1e-9)));
}

interface SessionLike {
  id: string;
  metadata?: Record<string, string> | null;
}

/**
 * Reverses one Checkout Session's grant by `fraction` of its charge. Safe to
 * call repeatedly with the same or a growing fraction.
 */
export async function reverseCheckoutSession(
  session: SessionLike,
  fraction: number,
  reason: ReversalReason,
): Promise<ReversalOutcome> {
  const metadata = session.metadata ?? {};
  const userId = typeof metadata.userId === 'string' && metadata.userId ? metadata.userId : null;
  const hold = reason === 'dispute';

  switch (metadata.kind) {
    case 'coins':
      return reverseBalance('coins', session.id, fraction, hold);
    case 'packs':
      return reverseBalance('packs', session.id, fraction, hold);
    case 'cosmetic': {
      const cosmeticId = metadata.cosmeticId;
      if (!userId || !cosmeticId) return NOTHING;
      if (fraction < 1 && !hold) return { ...NOTHING, kind: 'cosmetic', userId };
      await prisma.$transaction(async (tx) => {
        await tx.userCosmetic.deleteMany({ where: { userId, cosmeticId } });
        await tx.user.updateMany({
          where: { id: userId, equippedMatId: cosmeticId },
          data: { equippedMatId: null },
        });
        await tx.user.updateMany({
          where: { id: userId, equippedRoomBgId: cosmeticId },
          data: { equippedRoomBgId: null },
        });
        if (hold) await placeHold(tx, userId);
      });
      return { kind: 'cosmetic', userId, reversed: 1, shortfall: 0, held: hold };
    }
    case 'pro_gift': {
      // The buyer is `userId`; the PRO time sits on the friend's account.
      if (fraction < 1 && !hold) return { ...NOTHING, kind: 'pro_gift', userId };
      const recipientId = await reverseProGift(session.id);
      if (userId && hold) await placeHold(prisma, userId);
      return {
        kind: 'pro_gift',
        userId,
        reversed: recipientId ? 1 : 0,
        shortfall: 0,
        held: Boolean(userId && hold),
      };
    }
    case 'pro':
      if (userId && hold) await placeHold(prisma, userId);
      return { ...NOTHING, kind: 'pro', userId, held: Boolean(userId && hold) };
    default:
      return NOTHING;
  }
}

/** Disputes on charges with no Checkout Session (PRO renewals) still hold the account. */
export async function holdCustomer(stripeCustomerId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { stripeCustomerId },
    select: { id: true },
  });
  if (!user) return null;
  await placeHold(prisma, user.id);
  return user.id;
}

type HoldClient = Pick<typeof prisma, 'user'>;

async function placeHold(client: HoldClient, userId: string): Promise<void> {
  // Keep the first hold's timestamp: it marks when the problem started.
  await client.user.updateMany({
    where: { id: userId, paymentHoldAt: null },
    data: { paymentHoldAt: new Date() },
  });
}

interface PurchaseRow {
  id: string;
  userId: string;
  total: number;
  done: number;
  /** The PRO packs that came with a recharge; 0 for coins and for recharges sold before them. */
  proTotal: number;
  proDone: number;
}

async function reverseBalance(
  kind: 'coins' | 'packs',
  sessionId: string,
  fraction: number,
  disputed: boolean,
): Promise<ReversalOutcome> {
  return prisma.$transaction(async (tx) => {
    const rows =
      kind === 'coins'
        ? await tx.$queryRaw<PurchaseRow[]>`
            SELECT "id", "userId", "coins" AS total, "coinsReversed" AS done,
              0 AS "proTotal", 0 AS "proDone"
            FROM "coin_purchases" WHERE "stripeSessionId" = ${sessionId} FOR UPDATE`
        : await tx.$queryRaw<PurchaseRow[]>`
            SELECT "id", "userId", "packs" AS total, "packsReversed" AS done,
              "proPacks" AS "proTotal", "proPacksReversed" AS "proDone"
            FROM "pack_recharges" WHERE "stripeSessionId" = ${sessionId} FOR UPDATE`;
    const purchase = rows[0];
    // Never credited (or the account is gone): nothing to take back.
    if (!purchase) return NOTHING;

    const target = reversalTarget(purchase.total, fraction);
    const delta = target - purchase.done;
    const proTarget = reversalTarget(purchase.proTotal, fraction);
    const proDelta = proTarget - purchase.proDone;
    let shortfall = 0;
    if (delta > 0 || proDelta > 0) {
      const stock = kind === 'coins' ? null : await lockBoosterStock(tx, purchase.userId);
      const [balance] =
        kind === 'coins'
          ? await tx.$queryRaw<Array<{ value: number }>>`
              SELECT "coins" AS value FROM "users" WHERE "id" = ${purchase.userId} FOR UPDATE`
          : [{ value: stock?.available ?? 0 }];
      const taken = Math.min(Math.max(0, delta), Math.max(0, balance?.value ?? 0));
      shortfall = Math.max(0, delta) - taken;
      const now = new Date();
      if (kind === 'coins') {
        await tx.coinPurchase.update({
          where: { id: purchase.id },
          data: { coinsReversed: target, reversedAt: now },
        });
        await tx.user.update({
          where: { id: purchase.userId },
          data: {
            coins: { decrement: taken },
            coinReason: coinReason('payment_reversed', purchase.id),
          },
        });
      } else {
        // `lockBoosterStock` holds the player's row. A PRO pack already opened cannot come back.
        const credits =
          proDelta > 0
            ? await tx.user.findUnique({
                where: { id: purchase.userId },
                select: { proPackCredits: true },
              })
            : null;
        const proTaken = Math.min(Math.max(0, proDelta), credits?.proPackCredits ?? 0);
        shortfall += Math.max(0, proDelta) - proTaken;
        await tx.packRecharge.update({
          where: { id: purchase.id },
          data: {
            packsReversed: Math.max(target, purchase.done),
            proPacksReversed: Math.max(proTarget, purchase.proDone),
            reversedAt: now,
          },
        });
        await tx.user.update({
          where: { id: purchase.userId },
          data: {
            freeBoosters: (stock?.available ?? 0) - taken,
            proPackCredits: { decrement: proTaken },
            lastPackRefillAt: stock?.lastPackRefillAt,
          },
        });
      }
    }
    const held = disputed || shortfall > 0;
    if (held) await placeHold(tx, purchase.userId);
    return {
      kind,
      userId: purchase.userId,
      reversed: Math.max(0, delta) + Math.max(0, proDelta),
      shortfall,
      held,
    };
  });
}
