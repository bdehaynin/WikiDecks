import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as StripeModule from '@/lib/stripe';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  update: vi.fn(),
  createCustomer: vi.fn(),
  createCheckout: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: async () => 'user_test' }));
vi.mock('@/lib/prisma', () => ({
  prisma: { user: { findUnique: mocks.user, update: mocks.update } },
}));
vi.mock('@/lib/stripe', async (importOriginal) => {
  const actual = await importOriginal<typeof StripeModule>();
  return {
    ...actual,
    getStripe: () => ({
      customers: { create: mocks.createCustomer },
      checkout: { sessions: { create: mocks.createCheckout } },
    }),
    getAppUrl: () => 'https://wiki-decks.com',
  };
});

import { POST } from './route';

function request(kind: 'packs' | 'coins' = 'packs') {
  return new Request('https://wiki-decks.com/api/stripe/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, bundleId: 'coins-1000' }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({
    email: 'test@example.com',
    username: 'Test',
    stripeCustomerId: null,
    subscriptionTier: 'FREE',
    subscriptionExpiresAt: null,
  });
  mocks.createCustomer.mockResolvedValue({ id: 'cus_shared' });
  mocks.createCheckout.mockResolvedValue({
    id: 'cs_test',
    url: 'https://checkout.stripe.com/test',
  });
});

describe('Stripe checkout customer identity', () => {
  it.each(['packs', 'coins'] as const)(
    'enables local currency for %s while retaining the authoritative USD price',
    async (kind) => {
      const response = await POST(request(kind));
      expect(response.status).toBe(201);
      if (kind === 'packs') {
        expect(await response.json()).toMatchObject({ packs: 10, priceCents: 149 });
      }
      const parameters = mocks.createCheckout.mock.calls[0]![0];
      expect(parameters.adaptive_pricing).toEqual({ enabled: true });
      expect(parameters.line_items[0].price_data.currency).toBe('usd');
      expect(parameters.line_items[0].price_data.unit_amount).toBe(kind === 'packs' ? 149 : 249);
      expect(parameters).not.toHaveProperty('payment_method_types');
    },
  );
  it('uses the same Stripe idempotency key when concurrent first checkouts create a customer', async () => {
    const results = await Promise.all([POST(request()), POST(request())]);
    expect(results.map((response) => response.status)).toEqual([201, 201]);
    expect(mocks.createCustomer).toHaveBeenCalledTimes(2);
    for (const call of mocks.createCustomer.mock.calls) {
      expect(call).toEqual([
        { email: 'test@example.com', name: 'Test', metadata: { userId: 'user_test' } },
        { idempotencyKey: 'wikidecks-customer-user_test' },
      ]);
    }
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: 'user_test' },
      data: { stripeCustomerId: 'cus_shared' },
    });
  });

  it('reuses an existing customer without creating another', async () => {
    mocks.user.mockResolvedValue({ stripeCustomerId: 'cus_existing' });
    expect((await POST(request())).status).toBe(201);
    expect(mocks.createCustomer).not.toHaveBeenCalled();
    expect(mocks.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_existing' }),
    );
  });
});
