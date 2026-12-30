import { beforeEach, describe, expect, it, vi } from 'vitest';

const tx = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  coinPurchase: { update: vi.fn() },
  packRecharge: { update: vi.fn() },
  user: { update: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
  userCosmetic: { deleteMany: vi.fn() },
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    ...tx,
    $transaction: (run: (client: typeof tx) => unknown) => run(tx),
  },
}));

import {
  holdCustomer,
  reversalFraction,
  reversalTarget,
  reverseCheckoutSession,
} from './payment-reversals';

/** Queues the purchase row, then the balance row, for the next reversal. */
function rows(
  purchase: { total: number; done: number; proTotal?: number; proDone?: number } | null,
  balance?: number,
) {
  tx.$queryRaw.mockResolvedValueOnce(
    purchase ? [{ id: 'p1', userId: 'u1', proTotal: 0, proDone: 0, ...purchase }] : [],
  );
  if (balance !== undefined) tx.$queryRaw.mockResolvedValueOnce([{ value: balance }]);
}

beforeEach(() => {
  vi.clearAllMocks();
  tx.user.updateMany.mockResolvedValue({ count: 1 });
});

describe('reversal maths', () => {
  it('takes the refunded share of the charge, all of it for a dispute', () => {
    expect(reversalFraction({ amount: 1000, amount_refunded: 250 }, 'refund')).toBe(0.25);
    expect(reversalFraction({ amount: 1000, amount_refunded: 0 }, 'dispute')).toBe(1);
    expect(reversalFraction({ amount: 0, amount_refunded: 0 }, 'refund')).toBe(0);
    expect(reversalFraction({ amount: 1000, amount_refunded: 5000 }, 'refund')).toBe(1);
  });
  it('rounds down in the player’s favour without float drift', () => {
    expect(reversalTarget(10, 0.3)).toBe(3);
    expect(reversalTarget(5500, 0.5)).toBe(2750);
    expect(reversalTarget(7, 0.5)).toBe(3);
    expect(reversalTarget(7, 1)).toBe(7);
  });
});

describe('reverseCheckoutSession', () => {
  const coins = { id: 'cs_1', metadata: { kind: 'coins', userId: 'u1' } };

  it('takes back a partial refund’s share of the coins', async () => {
    rows({ total: 5500, done: 0 }, 9000);
    const outcome = await reverseCheckoutSession(coins, 0.5, 'refund');
    expect(outcome).toEqual({
      kind: 'coins',
      userId: 'u1',
      reversed: 2750,
      shortfall: 0,
      held: false,
    });
    expect(tx.coinPurchase.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { coinsReversed: 2750, reversedAt: expect.any(Date) },
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { coins: { decrement: 2750 }, coinReason: expect.stringMatching(/^payment_reversed:/) },
    });
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('only takes the difference when a second refund raises the total', async () => {
    rows({ total: 5500, done: 2750 }, 9000);
    const outcome = await reverseCheckoutSession(coins, 1, 'refund');
    expect(outcome.reversed).toBe(2750);
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { coins: { decrement: 2750 }, coinReason: expect.stringMatching(/^payment_reversed:/) },
    });
  });

  it('does nothing on a redelivery that is already fully reversed', async () => {
    rows({ total: 5500, done: 5500 });
    const outcome = await reverseCheckoutSession(coins, 1, 'refund');
    expect(outcome.reversed).toBe(0);
    expect(tx.user.update).not.toHaveBeenCalled();
    expect(tx.coinPurchase.update).not.toHaveBeenCalled();
  });

  it('never drives the balance negative and holds the account for the shortfall', async () => {
    rows({ total: 5500, done: 0 }, 1000);
    const outcome = await reverseCheckoutSession(coins, 1, 'refund');
    expect(outcome).toMatchObject({ reversed: 5500, shortfall: 4500, held: true });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { coins: { decrement: 1000 }, coinReason: expect.stringMatching(/^payment_reversed:/) },
    });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', paymentHoldAt: null },
      data: { paymentHoldAt: expect.any(Date) },
    });
  });

  it('holds on a dispute even when the balance covers it', async () => {
    rows({ total: 10, done: 0 });
    // Nothing stored since the last opening: the clock has filled the stock again.
    tx.user.findUnique.mockResolvedValueOnce({
      freeBoosters: 0,
      lastPackRefillAt: new Date(Date.now() - 86_400_000),
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
    });
    const outcome = await reverseCheckoutSession(
      { id: 'cs_2', metadata: { kind: 'packs', userId: 'u1' } },
      1,
      'dispute',
    );
    expect(outcome).toMatchObject({ kind: 'packs', reversed: 10, shortfall: 0, held: true });
    expect(tx.packRecharge.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: { packsReversed: 10, proPacksReversed: 0, reversedAt: expect.any(Date) },
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: {
        freeBoosters: 0,
        proPackCredits: { decrement: 0 },
        lastPackRefillAt: expect.any(Date),
      },
    });
  });

  it.each([
    { credits: 1, taken: 1, shortfall: 0, held: false },
    { credits: 0, taken: 0, shortfall: 1, held: true },
  ])(
    'takes the PRO pack of a refunded recharge back, $credits left to open',
    async ({ credits, taken, shortfall, held }) => {
      rows({ total: 10, done: 0, proTotal: 1 });
      tx.user.findUnique
        .mockResolvedValueOnce({
          freeBoosters: 10,
          lastPackRefillAt: new Date(),
          subscriptionTier: 'FREE',
          subscriptionExpiresAt: null,
        })
        .mockResolvedValueOnce({ proPackCredits: credits });
      const outcome = await reverseCheckoutSession(
        { id: 'cs_2', metadata: { kind: 'packs', userId: 'u1' } },
        1,
        'refund',
      );
      expect(outcome).toMatchObject({ reversed: 11, shortfall, held });
      expect(tx.user.update.mock.calls[0]![0].data).toMatchObject({
        freeBoosters: 0,
        proPackCredits: { decrement: taken },
      });
    },
  );

  it('leaves the PRO pack on a partial refund of a recharge', async () => {
    rows({ total: 10, done: 0, proTotal: 1 });
    tx.user.findUnique.mockResolvedValueOnce({
      freeBoosters: 10,
      lastPackRefillAt: new Date(),
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
    });
    const outcome = await reverseCheckoutSession(
      { id: 'cs_2', metadata: { kind: 'packs', userId: 'u1' } },
      0.5,
      'refund',
    );
    expect(outcome).toMatchObject({ reversed: 5, shortfall: 0, held: false });
    expect(tx.packRecharge.update.mock.calls[0]![0].data).toMatchObject({
      packsReversed: 5,
      proPacksReversed: 0,
    });
  });

  it('ignores sessions that never credited anything', async () => {
    rows(null);
    expect((await reverseCheckoutSession(coins, 1, 'refund')).kind).toBe('none');
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('removes and unequips a cosmetic on a full refund, keeps it on a partial one', async () => {
    const cosmetic = {
      id: 'cs_3',
      metadata: { kind: 'cosmetic', userId: 'u1', cosmeticId: 'mat-x' },
    };
    await reverseCheckoutSession(cosmetic, 0.5, 'refund');
    expect(tx.userCosmetic.deleteMany).not.toHaveBeenCalled();

    const outcome = await reverseCheckoutSession(cosmetic, 1, 'refund');
    expect(outcome).toMatchObject({ kind: 'cosmetic', reversed: 1, held: false });
    expect(tx.userCosmetic.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', cosmeticId: 'mat-x' },
    });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', equippedMatId: 'mat-x' },
      data: { equippedMatId: null },
    });
  });

  it('only holds a PRO checkout on dispute (subscription events revoke access)', async () => {
    const pro = { id: 'cs_4', metadata: { kind: 'pro', userId: 'u1' } };
    expect((await reverseCheckoutSession(pro, 1, 'refund')).held).toBe(false);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect((await reverseCheckoutSession(pro, 1, 'dispute')).held).toBe(true);
  });
});

describe('holdCustomer', () => {
  it('holds the account linked to a Stripe customer', async () => {
    tx.user.findUnique.mockResolvedValueOnce({ id: 'u1' });
    expect(await holdCustomer('cus_1')).toBe('u1');
    tx.user.findUnique.mockResolvedValueOnce(null);
    expect(await holdCustomer('cus_unknown')).toBeNull();
  });
});
