/** Opt-in: point FAIR_PLAY_TEST_DATABASE_URL at an isolated disposable database. */
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { reverseCheckoutSession } from './payment-reversals';

const mocks = vi.hoisted(() => ({ userId: vi.fn(), draw: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./purchase-receipts', () => ({ sendPurchaseReceipt: vi.fn() }));
vi.mock('./pack-action-guard', () => ({ guardPackAction: async () => ({ allowed: true }) }));
vi.mock('./pack-opener', () => ({ openPackFromDefinition: mocks.draw }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.userId }));

import { POST as openProPack } from '@/app/api/packs/pro-daily/route';
import { POST as webhook } from '@/app/api/stripe/webhook/route';

const SECRET = 'whsec_offers_test';

describe.skipIf(!process.env.FAIR_PLAY_TEST_DATABASE_URL)('offers with real PostgreSQL', () => {
  const tag = randomUUID().slice(0, 8);
  const ids: string[] = [];
  let cardId = '';

  const player = async () => {
    const user = await prisma.user.create({
      data: {
        username: `offer${ids.length}${tag}`,
        email: `${tag}-offer${ids.length}@example.invalid`,
        coins: 0,
        freeBoosters: 0,
        lastPackRefillAt: new Date(),
      },
      select: { id: true },
    });
    ids.push(user.id);
    return user.id;
  };
  const state = (id: string) =>
    prisma.user.findUniqueOrThrow({
      where: { id },
      select: { coins: true, freeBoosters: true, proPackCredits: true, paymentHoldAt: true },
    });
  /** A payment, as Stripe signs and sends it. */
  const pay = async (id: string, sessionId: string, metadata: Record<string, string>) => {
    const payload = JSON.stringify({
      id: `evt_${sessionId}`,
      object: 'event',
      type: 'checkout.session.completed',
      created: 1_800_000_000,
      data: {
        object: {
          id: sessionId,
          object: 'checkout.session',
          payment_status: 'paid',
          amount_total: 349,
          currency: 'usd',
          metadata: { userId: id, ...metadata },
        },
      },
    });
    const signature = await Stripe.webhooks.generateTestHeaderStringAsync({
      payload,
      secret: SECRET,
    });
    const response = await webhook(
      new Request('http://localhost/api/stripe/webhook', {
        method: 'POST',
        headers: { 'stripe-signature': signature },
        body: payload,
      }),
    );
    return response.status;
  };
  const small = { kind: 'coins', bundleId: 'coins-2500', coins: '2500' };
  const large = { kind: 'coins', bundleId: 'coins-6000', coins: '6000' };
  const recharge = { kind: 'packs' };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.FAIR_PLAY_TEST_DATABASE_URL;
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_offers');
    vi.stubEnv('STRIPE_WEBHOOK_SECRET', SECRET);
    const title = `Offers ${tag}`;
    const card = await prisma.card.create({
      data: { wikiTitle: title, displayTitle: title, snippet: 'x', rarity: 'RARE' },
    });
    cardId = card.id;
    mocks.draw.mockResolvedValue({
      packId: 'pro-daily',
      packName: 'PRO Pack',
      source: 'database',
      cards: Array.from({ length: 15 }, () => card),
      variants: Array.from({ length: 15 }, () => 'NORMAL'),
    });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.card.deleteMany({ where: { id: cardId } });
    await prisma.$disconnect();
  });

  it('doubles one small bundle per player, even when two payments land together', async () => {
    const id = await player();
    const statuses = await Promise.all([
      pay(id, `cs_a_${tag}`, small),
      pay(id, `cs_b_${tag}`, small),
      pay(id, `cs_a_${tag}`, small),
    ]);
    expect(statuses).toEqual([200, 200, 200]);
    expect((await state(id)).coins).toBe(7_500);
  });

  it('never doubles the large bundle, and a full refund takes the bonus back', async () => {
    const big = await player();
    await pay(big, `cs_big_${tag}`, large);
    expect((await state(big)).coins).toBe(6_000);

    const id = await player();
    await pay(id, `cs_first_${tag}`, small);
    expect((await state(id)).coins).toBe(5_000);
    const session = { id: `cs_first_${tag}`, metadata: { userId: id, ...small } };
    await reverseCheckoutSession(session, 1, 'refund');
    expect(await state(id)).toMatchObject({ coins: 0, paymentHoldAt: null });
    // The offer is spent: a refund does not bring it back.
    await pay(id, `cs_again_${tag}`, small);
    expect((await state(id)).coins).toBe(2_500);
  });

  it('gives a recharge its PRO pack, which opens once without PRO', async () => {
    const id = await player();
    await pay(id, `cs_packs_${tag}`, recharge);
    await pay(id, `cs_packs_${tag}`, recharge);
    expect(await state(id)).toMatchObject({ freeBoosters: 10, proPackCredits: 1 });

    mocks.userId.mockResolvedValue(id);
    const open = () =>
      openProPack(
        new Request('http://localhost/api/packs/pro-daily', { method: 'POST', body: '{}' }),
      );
    const statuses = (await Promise.all([open(), open()])).map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(1);
    expect((await state(id)).proPackCredits).toBe(0);
    expect(await prisma.userCard.count({ where: { userId: id } })).toBe(15);

    // Opened, so a refund cannot take it back: the account waits for the owner.
    const session = { id: `cs_packs_${tag}`, metadata: { userId: id, ...recharge } };
    const outcome = await reverseCheckoutSession(session, 1, 'refund');
    expect(outcome).toMatchObject({ reversed: 11, shortfall: 1, held: true });
    expect(await state(id)).toMatchObject({ freeBoosters: 0, proPackCredits: 0 });
  });

  it('takes an unopened PRO pack back without holding the account', async () => {
    const id = await player();
    await pay(id, `cs_unopened_${tag}`, recharge);
    const session = { id: `cs_unopened_${tag}`, metadata: { userId: id, ...recharge } };
    await reverseCheckoutSession(session, 1, 'refund');
    // The same refund delivered twice changes nothing more.
    await reverseCheckoutSession(session, 1, 'refund');
    expect(await state(id)).toMatchObject({
      freeBoosters: 0,
      proPackCredits: 0,
      paymentHoldAt: null,
    });
  });
});
