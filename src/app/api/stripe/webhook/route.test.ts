import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as PaymentReversals from '@/lib/server/payment-reversals';

const mocks = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  retrieve: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  user: vi.fn(),
  list: vi.fn(),
  transaction: vi.fn(),
  sessions: vi.fn(),
  charge: vi.fn(),
  reverse: vi.fn(),
  holdCustomer: vi.fn(),
  receipt: vi.fn(),
  cosmetic: vi.fn(),
  intent: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/stripe', () => ({
  PACK_RECHARGE_PACKS: 10,
  PACK_RECHARGE_PRO_PACKS: 1,
  getWebhookSecret: () => 'test-signing-secret',
  getStripe: () => ({
    webhooks: { constructEvent: mocks.constructEvent },
    subscriptions: { retrieve: mocks.retrieve, list: mocks.list, cancel: mocks.cancel },
    paymentIntents: { retrieve: mocks.intent },
    checkout: { sessions: { list: mocks.sessions } },
    charges: { retrieve: mocks.charge },
  }),
}));
vi.mock('@/lib/server/payment-reversals', async (importOriginal) => ({
  ...(await importOriginal<typeof PaymentReversals>()),
  reverseCheckoutSession: mocks.reverse,
  holdCustomer: mocks.holdCustomer,
}));
vi.mock('@/lib/server/purchase-receipts', () => ({ sendPurchaseReceipt: mocks.receipt }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { update: mocks.update, updateMany: mocks.updateMany, findUnique: mocks.user },
    userCosmetic: { create: mocks.cosmetic },
    $transaction: mocks.transaction,
  },
}));

import { BOOSTER_CAP } from '@/lib/boosters';

/** A free player whose packs were last counted `hoursAgo`. */
const stockOf = (freeBoosters: number, hoursAgo = 0) =>
  vi.fn().mockResolvedValue({
    freeBoosters,
    lastPackRefillAt: new Date(Date.now() - hoursAgo * 3_600_000),
    subscriptionTier: 'FREE',
    subscriptionExpiresAt: null,
  });
import { POST } from './route';

const end = 1800000000;
const subscription = {
  id: 'sub_test',
  metadata: { userId: 'user_test' },
  status: 'active',
  customer: 'cus_test',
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
  mocks.updateMany.mockResolvedValue({ count: 1 });
  mocks.user.mockResolvedValue({ stripeSubscriptionId: null, stripeCustomerId: 'cus_test' });
  mocks.list.mockResolvedValue({ data: [], has_more: false });
  mocks.receipt.mockResolvedValue('sent');
});

afterEach(() => vi.unstubAllEnvs());
describe('Stripe webhook', () => {
  it('refuses signed events from the wrong payment mode before touching balances', async () => {
    for (const [environment, livemode] of [
      ['preview', true],
      ['production', false],
    ] as const) {
      vi.stubEnv('VERCEL_ENV', environment);
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        livemode,
        data: { object: {} },
      });
      expect((await POST(request())).status).toBe(400);
    }
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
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
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'user_test', stripeSubscriptionId: null },
      data: {
        stripeSubscriptionId: 'sub_test',
        subscriptionTier: 'PRO',
        subscriptionExpiresAt: new Date(end * 1000),
      },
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
      expect(mocks.updateMany).toHaveBeenCalledWith(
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

  it.each(['cad', 'aud', 'gbp'])(
    'credits a localized %s recharge using the USD integration amount',
    async (presentmentCurrency) => {
      const create = vi.fn().mockResolvedValue({});
      const credit = vi.fn().mockResolvedValue({});
      mocks.transaction.mockImplementation((run) =>
        run({
          packRecharge: { create },
          $queryRaw: vi.fn(),
          user: { update: credit, findUnique: stockOf(0) },
        }),
      );
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.async_payment_succeeded',
        data: {
          object: {
            id: 'cs_recharge',
            presentment_details: {
              presentment_amount: 300,
              presentment_currency: presentmentCurrency,
            },
            payment_status: 'paid',
            metadata: { kind: 'packs', userId: 'user_test', packs: '99999' },
            amount_total: 199,
            currency: 'usd',
          },
        },
      });

      expect((await POST(request())).status).toBe(200);
      expect(create).toHaveBeenCalledWith({
        data: {
          userId: 'user_test',
          stripeSessionId: 'cs_recharge',
          packs: 10,
          proPacks: 1,
          amountCents: 199,
          currency: 'usd',
        },
      });
      expect(credit).toHaveBeenCalledWith({
        where: { id: 'user_test' },
        data: {
          freeBoosters: 10,
          proPackCredits: { increment: 1 },
          lastPackRefillAt: expect.any(Date),
        },
      });
    },
  );

  it.each(['coins', 'packs'])(
    'acknowledges duplicate %s deliveries by Prisma code without granting twice',
    async (kind) => {
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_duplicate',
            payment_status: 'paid',
            metadata: { kind, userId: 'user_test', coins: '5500' },
          },
        },
      });
      mocks.transaction.mockRejectedValueOnce({ code: 'P2002', message: 'localized error' });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.update).not.toHaveBeenCalled();
    },
  );

  it('returns a retryable failure when a recharge cannot update its account', async () => {
    mocks.constructEvent.mockReturnValue({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_missing_user',
          payment_status: 'paid',
          metadata: { kind: 'packs', userId: 'deleted_user' },
        },
      },
    });
    mocks.transaction.mockImplementation((run) =>
      run({
        packRecharge: { create: vi.fn().mockResolvedValue({}) },
        $queryRaw: vi.fn(),
        user: { findUnique: vi.fn().mockResolvedValue(null) },
      }),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await POST(request())).status).toBe(500);
    log.mockRestore();
  });

  it.each([
    { stored: BOOSTER_CAP - 2, hoursAgo: 0, added: 2 },
    { stored: 0, hoursAgo: 24, added: 0 },
  ])(
    'records only the $added packs that fit under the cap',
    async ({ stored, hoursAgo, added }) => {
      const create = vi.fn().mockResolvedValue({});
      const credit = vi.fn().mockResolvedValue({});
      mocks.transaction.mockImplementation((run) =>
        run({
          packRecharge: { create },
          $queryRaw: vi.fn(),
          user: { update: credit, findUnique: stockOf(stored, hoursAgo) },
        }),
      );
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        created: 1,
        data: {
          object: {
            id: 'cs_cap',
            payment_status: 'paid',
            metadata: { kind: 'packs', userId: 'user_test' },
          },
        },
      });
      expect((await POST(request())).status).toBe(200);
      expect(create.mock.calls[0]![0].data.packs).toBe(added);
      expect(credit.mock.calls[0]![0].data).toEqual({
        freeBoosters: BOOSTER_CAP,
        proPackCredits: { increment: 1 },
        lastPackRefillAt: expect.any(Date),
      });
    },
  );

  it('cancels PRO paid for after the account was deleted', async () => {
    mocks.user.mockResolvedValue(null);
    mocks.retrieve.mockResolvedValue({ ...subscription, livemode: true });
    mocks.constructEvent.mockReturnValue({
      type: 'customer.subscription.created',
      data: { object: subscription },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await POST(request())).status).toBe(200);
    expect(mocks.cancel).toHaveBeenCalledWith('sub_test');
    log.mockRestore();
  });

  it('preserves a replacement subscription when an old subscription deletion arrives', async () => {
    mocks.user.mockResolvedValue({ stripeSubscriptionId: 'sub_new', stripeCustomerId: 'cus_test' });
    mocks.retrieve.mockResolvedValue({ ...subscription, id: 'sub_new' });
    mocks.constructEvent.mockReturnValue({
      type: 'customer.subscription.deleted',
      data: { object: { ...subscription, id: 'sub_old', status: 'canceled' } },
    });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user_test', stripeSubscriptionId: 'sub_new' },
        data: expect.objectContaining({ stripeSubscriptionId: 'sub_new', subscriptionTier: 'PRO' }),
      }),
    );
  });

  it('keeps gifted PRO running when the subscription is cancelled', async () => {
    const giftEnd = new Date((end + 90 * 86_400) * 1000);
    vi.useFakeTimers({ now: (end - 86_400) * 1000 });
    try {
      mocks.user.mockResolvedValue({
        stripeSubscriptionId: 'sub_test',
        stripeCustomerId: 'cus_test',
        giftedProUntil: giftEnd,
      });
      mocks.retrieve.mockResolvedValue({ ...subscription, status: 'canceled' });
      mocks.constructEvent.mockReturnValue({
        type: 'customer.subscription.deleted',
        data: { object: { ...subscription, status: 'canceled' } },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'user_test', stripeSubscriptionId: 'sub_test', giftedProUntil: giftEnd },
          data: expect.objectContaining({
            subscriptionTier: 'PRO',
            subscriptionExpiresAt: giftEnd,
          }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('adopts another active subscription before revoking the canceled current one', async () => {
    mocks.user.mockResolvedValue({
      stripeSubscriptionId: 'sub_test',
      stripeCustomerId: 'cus_test',
    });
    mocks.list.mockResolvedValue({
      data: [{ ...subscription, id: 'sub_replacement' }],
      has_more: false,
    });
    mocks.constructEvent.mockReturnValue({
      type: 'customer.subscription.deleted',
      data: { object: { ...subscription, status: 'canceled' } },
    });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          stripeSubscriptionId: 'sub_replacement',
          subscriptionTier: 'PRO',
        }),
      }),
    );
  });

  it('retries identity reconciliation when another delivery adopts a replacement during the external read', async () => {
    mocks.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValue({ count: 1 });
    mocks.user
      .mockResolvedValueOnce({ stripeSubscriptionId: 'sub_test', stripeCustomerId: 'cus_test' })
      .mockResolvedValue({ stripeSubscriptionId: 'sub_new', stripeCustomerId: 'cus_test' });
    mocks.retrieve.mockResolvedValue({ ...subscription, id: 'sub_new' });
    mocks.constructEvent.mockReturnValue({
      type: 'customer.subscription.deleted',
      data: { object: { ...subscription, status: 'canceled' } },
    });
    expect((await POST(request())).status).toBe(200);
    expect(mocks.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { id: 'user_test', stripeSubscriptionId: 'sub_new' },
        data: expect.objectContaining({ subscriptionTier: 'PRO' }),
      }),
    );
  });

  it('does not reconcile subscription metadata onto a different Stripe customer', async () => {
    mocks.user.mockResolvedValue({ stripeSubscriptionId: null, stripeCustomerId: 'cus_other' });
    mocks.constructEvent.mockReturnValue({
      type: 'customer.subscription.updated',
      data: { object: subscription },
    });
    const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await POST(request())).status).toBe(200);
    expect(mocks.updateMany).not.toHaveBeenCalled();
    log.mockRestore();
  });

  describe('refunds and disputes', () => {
    const charge = {
      id: 'ch_1',
      amount: 1000,
      amount_refunded: 500,
      payment_intent: 'pi_1',
      customer: 'cus_test',
    };
    const session = { id: 'cs_1', metadata: { kind: 'coins', userId: 'user_test' } };

    beforeEach(() => {
      mocks.reverse.mockResolvedValue({
        kind: 'coins',
        userId: 'user_test',
        reversed: 0,
        shortfall: 0,
        held: false,
      });
    });

    it('reverses the refunded share of the checkout behind the charge', async () => {
      mocks.sessions.mockResolvedValue({ data: [session] });
      mocks.constructEvent.mockReturnValue({ type: 'charge.refunded', data: { object: charge } });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.sessions).toHaveBeenCalledWith({ payment_intent: 'pi_1', limit: 1 });
      expect(mocks.reverse).toHaveBeenCalledWith(session, 0.5, 'refund');
    });

    it('reverses the whole charge on a dispute, fetching the charge first', async () => {
      mocks.sessions.mockResolvedValue({ data: [session] });
      mocks.charge.mockResolvedValue(charge);
      mocks.constructEvent.mockReturnValue({
        type: 'charge.dispute.created',
        data: { object: { id: 'dp_1', status: 'needs_response', charge: 'ch_1' } },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.charge).toHaveBeenCalledWith('ch_1');
      expect(mocks.reverse).toHaveBeenCalledWith(session, 1, 'dispute');
    });

    it('holds the customer when a disputed charge has no checkout session', async () => {
      mocks.sessions.mockResolvedValue({ data: [] });
      mocks.charge.mockResolvedValue({ ...charge, payment_intent: null });
      mocks.holdCustomer.mockResolvedValue('user_test');
      mocks.constructEvent.mockReturnValue({
        type: 'charge.dispute.created',
        data: { object: { id: 'dp_2', status: 'needs_response', charge: 'ch_1' } },
      });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      expect((await POST(request())).status).toBe(200);
      expect(mocks.holdCustomer).toHaveBeenCalledWith('cus_test');
      expect(mocks.reverse).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('leaves an inquiry alone until money is withdrawn', async () => {
      mocks.sessions.mockResolvedValue({ data: [session] });
      mocks.charge.mockResolvedValue(charge);
      const dispute = { id: 'dp_3', status: 'warning_needs_response', charge: 'ch_1' };
      mocks.constructEvent.mockReturnValue({
        type: 'charge.dispute.created',
        data: { object: dispute },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.reverse).not.toHaveBeenCalled();
      mocks.constructEvent.mockReturnValue({
        type: 'charge.dispute.funds_withdrawn',
        data: { object: { ...dispute, status: 'needs_response' } },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.reverse).toHaveBeenCalledWith(session, 1, 'dispute');
    });

    it.each([
      { refunded: true, disputed: false },
      { refunded: false, disputed: true },
    ])('grants nothing for a payment already given back: %o', async (state) => {
      mocks.intent.mockResolvedValue({ latest_charge: { ...charge, ...state } });
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        data: {
          object: { ...session, payment_status: 'paid', payment_intent: 'pi_1' },
        },
      });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      expect((await POST(request())).status).toBe(200);
      expect(mocks.transaction).not.toHaveBeenCalled();
      expect(mocks.receipt).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('takes back the share refunded before a late grant', async () => {
      mocks.sessions.mockResolvedValue({ data: [session] });
      mocks.intent.mockResolvedValue({ latest_charge: charge });
      mocks.transaction.mockResolvedValue(undefined);
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        created: 1,
        data: {
          object: {
            ...session,
            metadata: { ...session.metadata, coins: '2500' },
            payment_status: 'paid',
            payment_intent: 'pi_1',
          },
        },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.transaction).toHaveBeenCalledOnce();
      expect(mocks.reverse).toHaveBeenCalledWith(session, 0.5, 'refund');
    });

    it('ignores refunds of charges it never sold through Checkout', async () => {
      mocks.sessions.mockResolvedValue({ data: [] });
      mocks.constructEvent.mockReturnValue({ type: 'charge.refunded', data: { object: charge } });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.reverse).not.toHaveBeenCalled();
      expect(mocks.holdCustomer).not.toHaveBeenCalled();
    });
  });

  describe('contract copy email', () => {
    const paid = {
      id: 'cs_paid',
      payment_status: 'paid',
      metadata: { kind: 'coins', userId: 'user_test', coins: '2500', bundleId: 'coins-2500' },
      amount_total: 349,
      currency: 'usd',
    };

    function creditCoins(earlier = 1) {
      const create = vi.fn().mockResolvedValue({});
      const update = vi.fn().mockResolvedValue({});
      mocks.transaction.mockImplementation((run) =>
        run({
          $queryRaw: vi.fn(),
          coinPurchase: { create, count: vi.fn().mockResolvedValue(earlier) },
          user: { update },
        }),
      );
      return { create, update };
    }

    it.each([
      { bundleId: 'coins-2500', coins: '2500', earlier: 0, credited: 5000 },
      { bundleId: 'coins-2500', coins: '2500', earlier: 1, credited: 2500 },
      { bundleId: 'coins-6000', coins: '6000', earlier: 0, credited: 6000 },
    ])(
      'credits $credited coins for $bundleId after $earlier earlier purchases',
      async ({ bundleId, coins, earlier, credited }) => {
        const { create, update } = creditCoins(earlier);
        mocks.constructEvent.mockReturnValue({
          type: 'checkout.session.completed',
          created: 1_800_000_000,
          data: { object: { ...paid, metadata: { ...paid.metadata, bundleId, coins } } },
        });
        expect((await POST(request())).status).toBe(200);
        // The recorded amount is the credited one, so a refund takes the bonus back too.
        expect(create.mock.calls[0]![0].data.coins).toBe(credited);
        expect(update).toHaveBeenCalledWith({
          where: { id: 'user_test' },
          data: {
            coins: { increment: credited },
            coinReason: expect.stringMatching(/^coins_bought:/),
          },
        });
      },
    );

    it('sends the copy after the grant, dated when Stripe confirmed the payment', async () => {
      const { create } = creditCoins();
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        created: 1_800_000_000,
        data: { object: paid },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.receipt).toHaveBeenCalledTimes(1);
      expect(mocks.receipt).toHaveBeenCalledWith(
        expect.objectContaining({
          session: expect.objectContaining({ id: 'cs_paid' }),
          userId: 'user_test',
          kind: 'coins',
          paidAt: new Date(1_800_000_000 * 1000),
        }),
      );
      expect(create.mock.invocationCallOrder[0]!).toBeLessThan(
        mocks.receipt.mock.invocationCallOrder[0]!,
      );
    });

    it('still sends the copy on a redelivery of an already-granted purchase', async () => {
      mocks.transaction.mockRejectedValueOnce({ code: 'P2002' });
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        created: 1_800_000_000,
        data: { object: paid },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.receipt).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'coins', userId: 'user_test' }),
      );
    });

    it('sends nothing while the payment is still pending', async () => {
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        created: 1_800_000_000,
        data: { object: { ...paid, payment_status: 'unpaid' } },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.receipt).not.toHaveBeenCalled();
    });

    it('sends the copy for a cosmetic and for the first PRO payment', async () => {
      mocks.cosmetic.mockResolvedValue({});
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        created: 1_800_000_000,
        data: {
          object: {
            id: 'cs_mat',
            payment_status: 'paid',
            metadata: { kind: 'cosmetic', userId: 'user_test', cosmeticId: 'mat-gold' },
          },
        },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.cosmetic).toHaveBeenCalledWith({
        data: { userId: 'user_test', cosmeticId: 'mat-gold' },
      });
      expect(mocks.receipt).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'cosmetic' }));

      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        created: 1_800_000_000,
        data: {
          object: {
            id: 'cs_pro',
            payment_status: 'paid',
            subscription: 'sub_test',
            metadata: { kind: 'pro', userId: 'user_test' },
          },
        },
      });
      expect((await POST(request())).status).toBe(200);
      expect(mocks.receipt).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'pro' }));
    });

    it('answers 500 so Stripe retries when the copy cannot be sent', async () => {
      creditCoins();
      mocks.receipt.mockRejectedValueOnce(new Error('Resend down'));
      mocks.constructEvent.mockReturnValue({
        type: 'checkout.session.completed',
        created: 1_800_000_000,
        data: { object: paid },
      });
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect((await POST(request())).status).toBe(500);
      log.mockRestore();
    });
  });
});
