import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { GET } from './route';

const create = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn(async () => 'u-1') }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: vi.fn() } } }));
vi.mock('@/lib/stripe', () => ({
  getAppUrl: () => 'http://localhost',
  getStripe: () => ({ billingPortal: { sessions: { create } } }),
}));

const user = vi.mocked(prisma.user.findUnique);
const open = () => GET(new Request('http://localhost/api/stripe/portal'));

beforeEach(() => vi.clearAllMocks());

describe('GET /api/stripe/portal', () => {
  it('opens the portal for a paying player', async () => {
    user.mockResolvedValue({ stripeCustomerId: 'cus_1' } as never);
    create.mockResolvedValue({ url: 'https://billing.example/session' });
    expect(await (await open()).json()).toEqual({ url: 'https://billing.example/session' });
  });

  it('tells a player whose PRO was a gift when it ends, not to subscribe', async () => {
    user.mockResolvedValue({
      stripeCustomerId: null,
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: new Date(Date.now() + 86_400_000),
    } as never);
    const response = await open();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'GIFTED_PRO',
      error: expect.stringContaining('was a gift'),
    });
  });

  it('has nothing to manage for a player who never paid', async () => {
    user.mockResolvedValue({ stripeCustomerId: null, subscriptionTier: 'FREE' } as never);
    expect(await (await open()).json()).toMatchObject({ code: 'NO_CUSTOMER' });
  });
});
