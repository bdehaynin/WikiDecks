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

function request() {
  return new Request('https://wiki-decks.com/api/stripe/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'packs' }),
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
