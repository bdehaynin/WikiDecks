import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as StripeModule from '@/lib/stripe';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  update: vi.fn(),
  coinPurchases: vi.fn(),
  createCustomer: vi.fn(),
  createCheckout: vi.fn(),
  checkGiftRecipient: vi.fn(),
}));
vi.mock('@/lib/server/pro-gifts', () => ({ checkGiftRecipient: mocks.checkGiftRecipient }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/exchange-rates', () => ({
  getExchangeRates: async () => ({ date: '2026-10-16', rates: { USD: 1, CAD: 1.4166 } }),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: async () => 'user_test' }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: mocks.user, update: mocks.update },
    coinPurchase: { count: mocks.coinPurchases },
  },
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

import { SALES_TERMS_VERSION } from '@/lib/legal';
import { POST } from './route';

function request(
  kind: 'packs' | 'coins' = 'packs',
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return new Request('https://wiki-decks.com/api/stripe/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ kind, bundleId: 'coins-2500', ...extra }),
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
    salesTermsVersion: SALES_TERMS_VERSION,
    // An empty stockpile, its clock started now: a recharge is worth buying.
    freeBoosters: 0,
    lastPackRefillAt: new Date(),
  });
  mocks.coinPurchases.mockResolvedValue(0);
  mocks.createCustomer.mockResolvedValue({ id: 'cus_shared' });
  mocks.createCheckout.mockResolvedValue({
    id: 'cs_test',
    url: 'https://checkout.stripe.com/test',
  });
});

describe('paused purchases', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['packs', 'coins', 'pro', 'pro_gift'])(
    'refuses a %s checkout before touching Stripe',
    async (kind) => {
      vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'true');
      const response = await POST(request('packs', { kind }));
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: 'PURCHASES_PAUSED' });
      expect(mocks.createCustomer).not.toHaveBeenCalled();
      expect(mocks.createCheckout).not.toHaveBeenCalled();
    },
  );
});

describe('purchases from Japan', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['packs', 'coins', 'pro', 'pro_gift'])(
    'refuses a %s checkout from Japan even when sales are open',
    async (kind) => {
      vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'false');
      const response = await POST(request('packs', { kind }, { 'x-vercel-ip-country': 'JP' }));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        code: 'PURCHASES_BLOCKED_IN_COUNTRY',
        error: 'Purchases are not available in your country.',
      });
      expect(mocks.user).not.toHaveBeenCalled();
      expect(mocks.createCustomer).not.toHaveBeenCalled();
      expect(mocks.createCheckout).not.toHaveBeenCalled();
    },
  );

  it('still lets a visitor in Canada check out', async () => {
    vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'false');
    const response = await POST(request('packs', {}, { 'x-vercel-ip-country': 'CA' }));
    expect(response.status).toBe(201);
    expect(mocks.createCheckout).toHaveBeenCalledOnce();
  });

  it('refuses to charge in JPY', async () => {
    vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'false');
    const response = await POST(request('packs', { currency: 'JPY' }));
    expect(response.status).toBe(409);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });
});

describe('Terms of Sale acceptance', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([null, '2000-01-01'])(
    'asks for the current terms (accepted version %s) before touching Stripe',
    async (accepted) => {
      mocks.user.mockResolvedValue({
        email: 'test@example.com',
        username: 'Test',
        stripeCustomerId: null,
        subscriptionTier: 'FREE',
        subscriptionExpiresAt: null,
        salesTermsVersion: accepted,
      });
      const response = await POST(request('coins'));
      expect(response.status).toBe(428);
      expect(await response.json()).toMatchObject({
        code: 'TERMS_REQUIRED',
        version: SALES_TERMS_VERSION,
      });
      expect(mocks.createCustomer).not.toHaveBeenCalled();
      expect(mocks.createCheckout).not.toHaveBeenCalled();
    },
  );

  it('records the accepted terms version on the checkout session', async () => {
    expect((await POST(request('coins'))).status).toBe(201);
    expect(mocks.createCheckout.mock.calls[0]![0].metadata).toMatchObject({
      termsVersion: SALES_TERMS_VERSION,
    });
  });

  it('refuses Production sales while seller details are missing', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    const response = await POST(request('coins'));
    expect(response.status).toBe(503);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });
});

describe('Stripe checkout customer identity', () => {
  it.each(['packs', 'coins'] as const)(
    'enables local currency for %s while retaining the authoritative USD price',
    async (kind) => {
      expect((await POST(request(kind))).status).toBe(201);
      const parameters = mocks.createCheckout.mock.calls[0]![0];
      expect(parameters.adaptive_pricing).toEqual({ enabled: true });
      expect(parameters.line_items[0].price_data.currency).toBe('usd');
      expect(parameters.line_items[0].price_data.unit_amount).toBe(kind === 'packs' ? 199 : 349);
      expect(parameters).not.toHaveProperty('payment_method_types');
    },
  );
  it('charges exactly the displayed local amount when the quote matches', async () => {
    const response = await POST(request('packs', { currency: 'CAD', expectedMinor: 282 }));
    expect(response.status).toBe(201);
    const parameters = mocks.createCheckout.mock.calls[0]![0];
    expect(parameters.adaptive_pricing).toEqual({ enabled: false });
    expect(parameters.line_items[0].price_data.currency).toBe('cad');
    expect(parameters.line_items[0].price_data.unit_amount).toBe(282);
  });

  it('refuses a checkout whose displayed amount no longer matches', async () => {
    const response = await POST(request('packs', { currency: 'CAD', expectedMinor: 300 }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'PRICE_CHANGED' });
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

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
    mocks.user.mockResolvedValue({
      stripeCustomerId: 'cus_existing',
      salesTermsVersion: SALES_TERMS_VERSION,
      freeBoosters: 0,
      lastPackRefillAt: new Date(),
    });
    expect((await POST(request())).status).toBe(201);
    expect(mocks.createCustomer).not.toHaveBeenCalled();
    expect(mocks.createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_existing' }),
    );
  });
});

describe('first purchase bonus', () => {
  const product = () =>
    mocks.createCheckout.mock.calls[0]![0].line_items[0].price_data.product_data;

  it('names the bonus on the payment page of a first purchase of the small bundle', async () => {
    expect((await POST(request('coins'))).status).toBe(201);
    expect(product()).toEqual({
      name: 'WikiDecks - 2,500 WikiCoins',
      description: 'First purchase bonus: 2,500 extra WikiCoins, once per player.',
    });
  });

  it('promises nothing to a player who bought coins before, nor on the large bundle', async () => {
    mocks.coinPurchases.mockResolvedValue(1);
    await POST(request('coins'));
    expect(product()).toEqual({ name: 'WikiDecks - 2,500 WikiCoins' });
    mocks.createCheckout.mockClear();
    mocks.coinPurchases.mockResolvedValue(0);
    await POST(request('coins', { bundleId: 'coins-6000' }));
    expect(product()).toEqual({ name: 'WikiDecks - 6,000 WikiCoins' });
  });
});

describe('booster recharge', () => {
  it('names the PRO pack that comes with the 10 boosters', async () => {
    expect((await POST(request('packs'))).status).toBe(201);
    expect(mocks.createCheckout.mock.calls[0]![0].line_items[0].price_data.product_data.name).toBe(
      'WikiDecks - Booster Recharge (10 boosters + 1 PRO pack)',
    );
  });

  it('is not sold while the stockpile is full, since every pack would be lost', async () => {
    mocks.user.mockResolvedValue({
      stripeCustomerId: 'cus_existing',
      subscriptionTier: 'FREE',
      subscriptionExpiresAt: null,
      salesTermsVersion: SALES_TERMS_VERSION,
      freeBoosters: 10,
      lastPackRefillAt: new Date(),
    });
    const response = await POST(request('packs'));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'BOOSTERS_FULL' });
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });
});

describe('PRO gift checkout', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_PURCHASES_PAUSED', 'false');
    mocks.checkGiftRecipient.mockResolvedValue({
      ok: true,
      recipient: { id: 'user_friend', username: 'Friend' },
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('charges the table price for the chosen length and names the friend', async () => {
    const response = await POST(
      request('packs', {
        kind: 'pro_gift',
        months: 12,
        recipientId: 'user_friend',
        note: ' Happy\nholidays! ',
      }),
    );
    expect(response.status).toBe(201);
    expect(mocks.checkGiftRecipient).toHaveBeenCalledWith('user_test', 'user_friend');
    const params = mocks.createCheckout.mock.calls[0]?.[0];
    expect(params.mode).toBe('payment');
    expect(params.line_items[0].price_data.unit_amount).toBe(7299);
    expect(params.line_items[0].price_data.product_data).toEqual({
      name: 'WikiDecks PRO, 1 year (gift)',
      description: 'Gifted to Friend',
    });
    expect(params.metadata).toMatchObject({
      userId: 'user_test',
      kind: 'pro_gift',
      recipientId: 'user_friend',
      months: '12',
      note: 'Happy holidays!',
    });
  });

  it('refuses a length that is not on sale', async () => {
    const response = await POST(
      request('packs', { kind: 'pro_gift', months: 2, recipientId: 'user_friend' }),
    );
    expect(response.status).toBe(400);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });

  it('passes on why a recipient cannot receive a gift', async () => {
    mocks.checkGiftRecipient.mockResolvedValue({
      ok: false,
      status: 403,
      message: 'You can only gift PRO to players on your friends list.',
    });
    const response = await POST(
      request('packs', { kind: 'pro_gift', months: 3, recipientId: 'user_stranger' }),
    );
    expect(response.status).toBe(403);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });
});
