import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    proCheckoutAttempt: {
      createMany: mocks.create,
      findUnique: mocks.find,
      updateMany: mocks.update,
      deleteMany: mocks.remove,
    },
  },
}));
import { getOrCreateProCheckout } from './pro-checkout';

let attempt: {
  userId: string;
  generation: string;
  parameters: unknown;
  stripeSessionId: string | null;
  createdAt: Date;
} | null;
const createSession = vi.fn();
const retrieveSession = vi.fn();
const expireSession = vi.fn();
const listSubscriptions = vi.fn();
const retrieveSubscription = vi.fn();
const retrievePrice = vi.fn();
const stripe = {
  prices: { retrieve: retrievePrice },
  checkout: {
    sessions: { create: createSession, retrieve: retrieveSession, expire: expireSession },
  },
  subscriptions: { list: listSubscriptions, retrieve: retrieveSubscription },
} as unknown as Stripe;
const input = {
  stripe,
  userId: 'user',
  customerId: 'cus',
  priceId: 'price',
  appUrl: 'https://wiki-decks.com',
};

beforeEach(() => {
  vi.resetAllMocks();
  attempt = null;
  mocks.create.mockImplementation(({ data }) => {
    if (!attempt) attempt = { ...data[0], stripeSessionId: null, createdAt: new Date() };
    return { count: 1 };
  });
  mocks.find.mockImplementation(() => attempt && { ...attempt });
  mocks.update.mockImplementation(({ data }) => {
    if (attempt) attempt.stripeSessionId = data.stripeSessionId;
    return { count: 1 };
  });
  mocks.remove.mockImplementation(() => {
    attempt = null;
    return { count: 1 };
  });
  listSubscriptions.mockResolvedValue({ data: [], has_more: false });
  retrievePrice.mockResolvedValue({
    active: true,
    currency: 'usd',
    unit_amount: 799,
    product: 'prod_pro',
    livemode: false,
    recurring: { interval: 'month', interval_count: 1 },
  });
  createSession.mockResolvedValue({ id: 'cs' });
  retrieveSession.mockResolvedValue({
    id: 'cs',
    status: 'open',
    url: 'https://checkout.stripe.com/cs',
  });
});

describe('persistent PRO checkout generations', () => {
  it('converges simultaneous starts on identical Stripe parameters and one idempotency key', async () => {
    const results = await Promise.all([
      getOrCreateProCheckout(input),
      getOrCreateProCheckout(input),
    ]);
    expect(results.map((result) => result.kind)).toEqual(['ready', 'ready']);
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(createSession.mock.calls[0]).toEqual(createSession.mock.calls[1]);
    expect(createSession.mock.calls[0]![1]).toEqual({
      idempotencyKey: `wikidecks-pro-${attempt!.generation}`,
    });
  });

  it('enables local currency for new subscriptions without changing frozen retry parameters', async () => {
    await getOrCreateProCheckout(input);
    expect(createSession.mock.calls[0]![0]).toMatchObject({ adaptive_pricing: { enabled: true } });
    // Simulate an older, not-yet-created generation from before Adaptive Pricing.
    const frozen = { ...(attempt!.parameters as Record<string, unknown>) };
    delete frozen.adaptive_pricing;
    attempt!.parameters = frozen;
    attempt!.stripeSessionId = null;
    createSession.mockClear();
    await getOrCreateProCheckout(input);
    expect(createSession.mock.calls[0]![0]).toEqual(frozen);
    expect(createSession.mock.calls[0]![0]).not.toHaveProperty('adaptive_pricing');
  });

  it('reuses an open session across a changed origin deployment', async () => {
    await getOrCreateProCheckout(input);
    createSession.mockClear();
    expect(
      (
        await getOrCreateProCheckout({
          ...input,
          appUrl: 'https://new.example',
        })
      ).kind,
    ).toBe('ready');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('does not reuse a frozen checkout for a different price', async () => {
    await getOrCreateProCheckout(input);
    createSession.mockClear();
    expect((await getOrCreateProCheckout({ ...input, priceId: 'price_new' })).kind).toBe(
      'needs_reconciliation',
    );
    expect(createSession).not.toHaveBeenCalled();
  });

  it('refuses inactive, incorrect amount, currency, or interval prices before creating a session', async () => {
    for (const change of [
      { active: false },
      { unit_amount: 999 },
      { currency: 'eur' },
      { recurring: { interval: 'year', interval_count: 1 } },
    ]) {
      retrievePrice.mockResolvedValueOnce({
        active: true,
        currency: 'usd',
        unit_amount: 799,
        recurring: { interval: 'month', interval_count: 1 },
        ...change,
      });
      expect((await getOrCreateProCheckout(input)).kind).toBe('needs_reconciliation');
    }
    expect(createSession).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('blocks a second checkout while a completed payment waits for entitlement processing', async () => {
    await getOrCreateProCheckout(input);
    retrieveSession.mockResolvedValue({ id: 'cs', status: 'complete', subscription: 'sub' });
    retrieveSubscription.mockResolvedValue({ status: 'active' });
    createSession.mockClear();
    expect((await getOrCreateProCheckout(input)).kind).toBe('processing');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('sells again after a cancelled subscription, also at another price or currency', async () => {
    await getOrCreateProCheckout(input);
    retrieveSession
      .mockResolvedValueOnce({ id: 'cs', status: 'complete', subscription: 'sub' })
      .mockResolvedValue({ id: 'cs2', status: 'open', url: 'https://checkout.stripe.com/cs2' });
    retrieveSubscription.mockResolvedValue({ status: 'canceled' });
    const charge = { currency: 'CAD', minor: 1132 };
    expect((await getOrCreateProCheckout({ ...input, charge })).kind).toBe('ready');
  });

  it('bills in the shown local currency on the same product, without adaptive pricing', async () => {
    const result = await getOrCreateProCheckout({
      ...input,
      charge: { currency: 'CAD', minor: 1132 },
    });
    expect(result.kind).toBe('ready');
    const parameters = createSession.mock.calls[0]![0];
    expect(parameters.adaptive_pricing).toEqual({ enabled: false });
    expect(parameters.line_items).toEqual([
      {
        price_data: {
          currency: 'cad',
          unit_amount: 1132,
          recurring: { interval: 'month' },
          product: 'prod_pro',
        },
        quantity: 1,
      },
    ]);
  });

  it('retires an unpaid frozen checkout when the shown currency or amount changes', async () => {
    await getOrCreateProCheckout(input);
    expect(createSession).toHaveBeenCalledTimes(1);
    createSession.mockResolvedValueOnce({ id: 'cs2' });
    retrieveSession.mockImplementation(async (id: string) => ({
      id,
      status: 'open',
      url: `https://checkout.stripe.com/${id}`,
    }));
    const result = await getOrCreateProCheckout({
      ...input,
      charge: { currency: 'CAD', minor: 1132 },
    });
    expect(expireSession).toHaveBeenCalledWith('cs');
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(createSession.mock.calls[1]![0].line_items[0].price_data.currency).toBe('cad');
    expect(result.kind).toBe('ready');
  });

  it('replaces an expired session using a new generation', async () => {
    await getOrCreateProCheckout(input);
    const oldGeneration = attempt!.generation;
    retrieveSession
      .mockResolvedValueOnce({ id: 'cs', status: 'expired' })
      .mockResolvedValue({ id: 'cs_new', status: 'open', url: 'https://checkout.stripe.com/new' });
    createSession.mockResolvedValue({ id: 'cs_new' });
    expect((await getOrCreateProCheckout(input)).kind).toBe('ready');
    expect(attempt!.generation).not.toBe(oldGeneration);
  });

  it('does not retry an ambiguous old generation beyond Stripe’s idempotency retention window', async () => {
    await getOrCreateProCheckout(input);
    attempt!.stripeSessionId = null;
    attempt!.createdAt = new Date(Date.now() - 24 * 3_600_000);
    createSession.mockClear();
    expect((await getOrCreateProCheckout(input)).kind).toBe('needs_reconciliation');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('blocks duplicate sales when Stripe has an active subscription but the local webhook is delayed', async () => {
    listSubscriptions.mockResolvedValue({
      data: [{ status: 'active', metadata: { userId: 'user' }, items: { data: [] } }],
      has_more: false,
    });
    expect((await getOrCreateProCheckout(input)).kind).toBe('active');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
  });
});
