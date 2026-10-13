import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  retrieve: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@/lib/stripe', () => ({
  PACK_RECHARGE_PACKS: 10,
  getWebhookSecret: () => 'test-signing-secret',
  getStripe: () => ({
    webhooks: { constructEvent: mocks.constructEvent },
    subscriptions: { retrieve: mocks.retrieve },
  }),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { update: mocks.update }, $transaction: mocks.transaction },
}));

import { POST } from './route';

const end = 1800000000;
const subscription = {
  id: 'sub_test',
  metadata: { userId: 'user_test' },
  status: 'active',
  items: { data: [{ current_period_end: end }] },
};

function request(signature = 'test-signature') {
  return new Request('https://wiki-decks.com/api/stripe/webhook', {
    method: 'POST',
    headers: signature ? { 'stripe-signature': signature } : {},
    body: '{"unaltered":"payload"}',
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.retrieve.mockResolvedValue(subscription);
  mocks.update.mockResolvedValue({});
});

describe('Stripe webhook', () => {
  it('rejects missing signatures before processing', async () => {
    expect((await POST(request(''))).status).toBe(400);
    expect(mocks.constructEvent).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('rejects invalid signatures', async () => {
    mocks.constructEvent.mockImplementationOnce(() => {
      throw new Error('bad signature');
    });
    expect((await POST(request())).status).toBe(400);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('uses current item-level periods when a stale subscription event arrives', async () => {
    mocks.constructEvent.mockReturnValue({
      type: 'customer.subscription.updated',
      data: { object: { ...subscription, status: 'past_due' } },
    });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.constructEvent).toHaveBeenCalledWith(
      '{"unaltered":"payload"}',
      'test-signature',
      'test-signing-secret',
    );
    expect(mocks.retrieve).toHaveBeenCalledWith('sub_test');
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'user_test' },
      data: { subscriptionTier: 'PRO', subscriptionExpiresAt: new Date(end * 1000) },
    });
  });

  it.each(['invoice.paid', 'invoice.payment_failed'])(
    'reconciles %s against current Stripe state',
    async (type) => {
      mocks.constructEvent.mockReturnValue({
        type,
        data: { object: { parent: { subscription_details: { subscription: 'sub_test' } } } },
      });
      mocks.retrieve.mockResolvedValue({ ...subscription, status: 'past_due' });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ subscriptionTier: 'FREE' }),
        }),
      );
    },
  );

  it('does not grant coins for an unpaid checkout', async () => {
    mocks.constructEvent.mockReturnValue({
      type: 'checkout.session.completed',
      data: {
        object: {
          payment_status: 'unpaid',
          metadata: { kind: 'coins', userId: 'user_test', coins: '5500' },
        },
      },
    });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
