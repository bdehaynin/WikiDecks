/**
 * app/api/cosmetics/buy/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for cosmetic purchases: auth, validation, coin deduction,
 * Stripe handoff and every engine outcome. The engine is mocked - threshold
 * truth (ownership, PRO gates) lives in `lib/server/cosmetics.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { SALES_TERMS_VERSION } from '@/lib/legal';
import { buyCosmetic } from '@/lib/server/cosmetics';
import { POST } from './route';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/exchange-rates', () => ({
  getExchangeRates: async () => ({ date: '2026-10-16', rates: { USD: 1, CAD: 1.4166 } }),
}));
const shop = vi.hoisted(() => ({ COSMETICS_SHOP_OPEN: true }));
vi.mock('@/lib/cosmetics-switch', () => shop);
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/cosmetics', () => ({ buyCosmetic: vi.fn() }));
const checkoutMocks = vi.hoisted(() => ({
  create: vi.fn(),
  user: vi.fn(),
  open: vi.fn(async () => ({ data: [] as unknown[] })),
  expire: vi.fn(),
}));
vi.mock('@/lib/stripe', () => ({
  getAppUrl: () => 'http://localhost:3000',
  getStripe: () => ({
    checkout: {
      sessions: {
        create: checkoutMocks.create,
        list: checkoutMocks.open,
        expire: checkoutMocks.expire,
      },
    },
  }),
  STRIPE_CURRENCY: 'usd',
}));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: checkoutMocks.user } } }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedBuy = vi.mocked(buyCosmetic);

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

function post(body?: unknown): Request {
  return new Request('http://localhost/api/cosmetics/buy', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('POST /api/cosmetics/buy', () => {
  it('answers 404 while the shop is shelved', async () => {
    shop.COSMETICS_SHOP_OPEN = false;
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ slot: 'mat', cosmeticId: 'mat-neon-cyberpunk' }))).status).toBe(404);
    shop.COSMETICS_SHOP_OPEN = true;
  });

  it('requires sign-in', async () => {
    expect((await POST(post({ cosmeticId: 'mat-neon-cyberpunk' }))).status).toBe(401);
    expect(mockedBuy).not.toHaveBeenCalled();
  });

  it('requires a cosmeticId', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({}))).status).toBe(400);
  });

  it('deducts coins at 201', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedBuy.mockResolvedValue({
      kind: 'ok',
      cosmeticId: 'mat-neon-cyberpunk',
      coinsRemaining: 500,
    });
    const res = await POST(post({ cosmeticId: 'mat-neon-cyberpunk' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ cosmeticId: 'mat-neon-cyberpunk', coinsRemaining: 500 });
    // Prices come from the catalogue row: the route passes ids only.
    expect(mockedBuy.mock.calls[0]?.[1]).toBe('mat-neon-cyberpunk');
  });

  it('enables Adaptive Pricing for cosmetic checkout without changing the USD price', async () => {
    mockedUserId.mockResolvedValue('u-1');
    checkoutMocks.user.mockResolvedValue({
      stripeCustomerId: 'cus_existing',
      salesTermsVersion: SALES_TERMS_VERSION,
    });
    checkoutMocks.create.mockResolvedValue({
      id: 'cs_cosmetic',
      url: 'https://stripe.test/session',
    });
    mockedBuy.mockImplementation(async (_user, _id, checkout) => ({
      kind: 'stripe',
      ...(await checkout({ id: 'mat', name: 'Mat', priceCents: 499 })),
    }));
    expect((await POST(post({ cosmeticId: 'mat' }))).status).toBe(201);
    expect(checkoutMocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        adaptive_pricing: { enabled: true },
        line_items: [
          expect.objectContaining({
            price_data: expect.objectContaining({ currency: 'usd', unit_amount: 499 }),
          }),
        ],
      }),
    );
  });

  it('asks for the Terms of Sale first, and leaves one open payment page per item', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedBuy.mockImplementation(async (_user, _id, checkout) => ({
      kind: 'stripe',
      ...(await checkout({ id: 'mat', name: 'Mat', priceCents: 499 })),
    }));
    checkoutMocks.user.mockResolvedValue({ stripeCustomerId: 'cus_1', salesTermsVersion: null });
    const refused = await POST(post({ cosmeticId: 'mat' }));
    expect(refused.status).toBe(428);
    expect(await refused.json()).toMatchObject({ code: 'TERMS_REQUIRED' });
    expect(checkoutMocks.create).not.toHaveBeenCalled();

    checkoutMocks.user.mockResolvedValue({
      stripeCustomerId: 'cus_1',
      salesTermsVersion: SALES_TERMS_VERSION,
    });
    checkoutMocks.create.mockResolvedValue({ id: 'cs_2', url: 'https://stripe.test/2' });
    checkoutMocks.open.mockResolvedValueOnce({
      data: [
        { id: 'cs_1', metadata: { cosmeticId: 'mat' } },
        { id: 'cs_other', metadata: { cosmeticId: 'room' } },
      ],
    });
    expect((await POST(post({ cosmeticId: 'mat' }))).status).toBe(201);
    expect(checkoutMocks.expire.mock.calls).toEqual([['cs_1']]);
  });

  it('hands real-money items to Stripe at 201', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedBuy.mockResolvedValue({
      kind: 'stripe',
      sessionId: 's-1',
      url: 'https://stripe.test/s-1',
    });
    const res = await POST(post({ cosmeticId: 'mat-royal-velvet' }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(
      expect.objectContaining({ sessionId: 's-1', url: 'https://stripe.test/s-1' }),
    );
  });

  it.each([
    ['unknown_item', 404],
    ['already_owned', 409],
    ['pro_required', 403],
    ['insufficient', 402],
    ['unpriced', 400],
    ['payments_unavailable', 503],
    ['not_found', 401],
  ])('maps %s to %i', async (kind, status) => {
    mockedUserId.mockResolvedValue('u-1');
    mockedBuy.mockResolvedValue({ kind } as Awaited<ReturnType<typeof buyCosmetic>>);
    expect((await POST(post({ cosmeticId: 'x' }))).status).toBe(status);
  });

  it('refuses real-money cosmetics from Japan with a country code', async () => {
    vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'false');
    mockedUserId.mockResolvedValue('u-1');
    mockedBuy.mockImplementation(async (_user, _item, _session, lock) =>
      lock
        ? { kind: 'payments_unavailable', message: lock.message, code: lock.code }
        : { kind: 'ok', cosmeticId: 'x', coinsRemaining: 0 },
    );
    const request = new Request('http://localhost/api/cosmetics/buy', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-vercel-ip-country': 'JP' },
      body: JSON.stringify({ cosmeticId: 'x' }),
    });
    const response = await POST(request);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'PURCHASES_BLOCKED_IN_COUNTRY' });
    expect((await POST(post({ cosmeticId: 'x' }))).status).toBe(201);
    vi.unstubAllEnvs();
  });
});
