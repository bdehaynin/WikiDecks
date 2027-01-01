import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  updateMany: vi.fn(),
  findReceipt: vi.fn(),
  findUser: vi.fn(),
  findCosmetic: vi.fn(),
  findCoins: vi.fn(),
  send: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    purchaseReceipt: {
      create: mocks.create,
      updateMany: mocks.updateMany,
      findUnique: mocks.findReceipt,
    },
    user: { findUnique: mocks.findUser },
    cosmeticItem: { findUnique: mocks.findCosmetic },
    coinPurchase: { findUnique: mocks.findCoins },
  },
}));
vi.mock('@/lib/server/email', () => ({ sendEmail: mocks.send }));
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://wiki-decks.com' }));

import { ReceiptNotSentError, sendPurchaseReceipt } from './purchase-receipts';

const session = {
  id: 'cs_1',
  amount_total: 349,
  currency: 'usd',
  total_details: { amount_tax: 0 },
  metadata: { kind: 'coins', userId: 'u1', bundleId: 'coins-2500', coins: '2500' },
} as unknown as Stripe.Checkout.Session;

function run(overrides: Partial<Parameters<typeof sendPurchaseReceipt>[0]> = {}) {
  return sendPurchaseReceipt({
    session,
    userId: 'u1',
    kind: 'coins',
    paidAt: new Date('2026-12-16T04:30:00Z'),
    ...overrides,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({});
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.findUser.mockResolvedValue({ email: 'ada@example.com', username: 'ada' });
  mocks.findCoins.mockResolvedValue({ coins: 2500 });
  mocks.send.mockResolvedValue({ sent: true });
});

describe('sendPurchaseReceipt', () => {
  it('records the purchase, sends one copy to the account email and stamps it sent', async () => {
    expect(await run()).toBe('sent');
    expect(mocks.create).toHaveBeenCalledWith({
      data: { userId: 'u1', stripeSessionId: 'cs_1', kind: 'coins' },
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const message = mocks.send.mock.calls[0]![0] as { to: string; subject: string; text: string };
    expect(message.to).toBe('ada@example.com');
    expect(message.subject).toContain('2,500 WikiCoins');
    expect(message.text).toContain('cs_1');
    const stamp = mocks.updateMany.mock.calls.at(-1)![0] as { data: { sentAt?: Date } };
    expect(stamp.data.sentAt).toBeInstanceOf(Date);
  });

  it('names the bonus a first purchase really received', async () => {
    mocks.findCoins.mockResolvedValue({ coins: 5000 });
    await run();
    const message = mocks.send.mock.calls[0]![0] as { text: string };
    expect(message.text).toContain('2,500 WikiCoins + 2,500 first purchase bonus');
  });

  it('claims only an unsent receipt with no live lease', async () => {
    await run();
    const claim = mocks.updateMany.mock.calls[0]![0] as {
      where: { sentAt: null; OR: unknown[] };
    };
    expect(claim.where.sentAt).toBeNull();
    expect(claim.where.OR).toHaveLength(2);
  });

  it('sends nothing on a redelivery once the copy went out', async () => {
    mocks.create.mockRejectedValueOnce({ code: 'P2002' });
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });
    mocks.findReceipt.mockResolvedValue({ sentAt: new Date() });
    expect(await run()).toBe('already_sent');
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('leaves the send to a concurrent delivery that holds the lease', async () => {
    mocks.updateMany.mockResolvedValueOnce({ count: 0 });
    mocks.findReceipt.mockResolvedValue({ sentAt: null });
    expect(await run()).toBe('in_progress');
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('retries a copy that failed earlier when Stripe redelivers', async () => {
    mocks.create.mockRejectedValueOnce({ code: 'P2002' });
    expect(await run()).toBe('sent');
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it('throws and releases the lease when the email is not accepted', async () => {
    mocks.send.mockResolvedValue({ sent: false });
    await expect(run()).rejects.toBeInstanceOf(ReceiptNotSentError);
    const release = mocks.updateMany.mock.calls.at(-1)![0] as { data: { claimedAt: null } };
    expect(release.data).toEqual({ claimedAt: null });
  });

  it('rethrows database errors other than a duplicate receipt', async () => {
    mocks.create.mockRejectedValueOnce(new Error('db down'));
    await expect(run()).rejects.toThrow('db down');
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('gives up without retrying when the account no longer exists', async () => {
    mocks.findUser.mockResolvedValue(null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await run()).toBe('no_recipient');
    expect(mocks.send).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('names the cosmetic that was bought', async () => {
    mocks.findCosmetic.mockResolvedValue({ name: 'Gold mat' });
    await run({
      kind: 'cosmetic',
      session: {
        ...session,
        metadata: { kind: 'cosmetic', userId: 'u1', cosmeticId: 'mat-gold' },
      } as unknown as Stripe.Checkout.Session,
    });
    expect(mocks.findCosmetic).toHaveBeenCalledWith({
      where: { id: 'mat-gold' },
      select: { name: true },
    });
    expect((mocks.send.mock.calls[0]![0] as { subject: string }).subject).toContain('Gold mat');
  });
});
