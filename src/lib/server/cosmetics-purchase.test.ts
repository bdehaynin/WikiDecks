import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ user: vi.fn(), item: vi.fn(), owned: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: mocks.user },
    cosmeticItem: { findUnique: mocks.item },
    userCosmetic: { findUnique: mocks.owned },
  },
}));

import { PURCHASES_PAUSED_MESSAGE } from '@/lib/purchases';
import { buyCosmetic } from './cosmetics';

describe('buyCosmetic while purchases are paused', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('never opens a Stripe session for a real-money item', async () => {
    vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'true');
    mocks.user.mockResolvedValue({ subscriptionTier: 'FREE', subscriptionExpiresAt: null });
    mocks.item.mockResolvedValue({
      id: 'mat',
      name: 'Mat',
      isProExclusive: false,
      priceCoins: null,
      priceCents: 499,
    });
    mocks.owned.mockResolvedValue(null);
    const createSession = vi.fn();

    expect(await buyCosmetic('u-1', 'mat', createSession)).toEqual({
      kind: 'payments_unavailable',
      message: PURCHASES_PAUSED_MESSAGE,
    });
    expect(createSession).not.toHaveBeenCalled();
  });
});
