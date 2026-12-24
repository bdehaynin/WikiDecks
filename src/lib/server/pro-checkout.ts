import { createHash, randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';
import { PRO_PRICE_USD_MONTHLY } from '@/lib/pro';

type Result =
  | { kind: 'ready'; session: Stripe.Checkout.Session }
  | { kind: 'active' | 'processing' | 'needs_reconciliation' };

function sameLineItem(
  a: Stripe.Checkout.SessionCreateParams.LineItem | undefined,
  b: Stripe.Checkout.SessionCreateParams.LineItem,
): boolean {
  if (!a) return false;
  if (a.price || b.price) return a.price === b.price;
  return (
    a.price_data?.currency === b.price_data?.currency &&
    a.price_data?.unit_amount === b.price_data?.unit_amount &&
    a.price_data?.product === b.price_data?.product
  );
}

/** One persisted generation freezes all request parameters across retries/deploys. */
export async function getOrCreateProCheckout({
  stripe,
  userId,
  customerId,
  priceId,
  appUrl,
  returnPath = '/pro',
  charge = { currency: 'USD', minor: Math.round(PRO_PRICE_USD_MONTHLY * 100) },
}: {
  stripe: Stripe;
  userId: string;
  customerId: string;
  priceId: string;
  appUrl: string;
  returnPath?: '/pro' | '/settings';
  /**
   * What the player was shown. USD uses the dashboard price (`priceId`);
   * any other currency is an inline monthly price in that currency on the
   * same Stripe product, fixed for the life of the subscription.
   */
  charge?: { currency: string; minor: number };
}): Promise<Result> {
  const price = await stripe.prices.retrieve(priceId);
  if (
    !price.active ||
    price.currency !== 'usd' ||
    price.unit_amount !== Math.round(PRO_PRICE_USD_MONTHLY * 100) ||
    price.recurring?.interval !== 'month' ||
    price.recurring.interval_count !== 1 ||
    (process.env.VERCEL_ENV === 'production' && !price.livemode) ||
    (process.env.VERCEL_ENV === 'preview' && price.livemode)
  ) {
    return { kind: 'needs_reconciliation' };
  }
  const productId = typeof price.product === 'string' ? price.product : price.product.id;
  const local = charge.currency !== 'USD';
  const lineItem: Stripe.Checkout.SessionCreateParams.LineItem = local
    ? {
        price_data: {
          currency: charge.currency.toLowerCase(),
          unit_amount: charge.minor,
          recurring: { interval: 'month' },
          product: productId,
        },
        quantity: 1,
      }
    : { price: priceId, quantity: 1 };
  // Backstop a missed/delayed activation webhook: never sell a second active
  // subscription just because the local entitlement has not caught up yet.
  const subscriptions = await stripe.subscriptions.list({
    customer: customerId,
    status: 'all',
    limit: 100,
  });
  if (
    subscriptions.data.some(
      (sub) =>
        ['active', 'trialing'].includes(sub.status) &&
        (sub.metadata.userId === userId ||
          sub.items.data.some((item) => item.price.id === priceId)),
    )
  )
    return { kind: 'active' };
  if (subscriptions.has_more) return { kind: 'needs_reconciliation' };

  for (let pass = 0; pass < 3; pass += 1) {
    const generation = randomUUID();
    const suffix = Array.from(
      createHash('sha256').update(generation).digest().subarray(0, 8),
      (byte) => String.fromCharCode(97 + (byte % 26)),
    ).join('');
    const parameters: Stripe.Checkout.SessionCreateParams = {
      integration_identifier: `wikidecks_pro_${suffix}`,
      mode: 'subscription',
      adaptive_pricing: { enabled: !local },
      customer: customerId,
      line_items: [lineItem],
      metadata: { userId, kind: 'pro', checkoutGeneration: generation },
      subscription_data: { metadata: { userId, kind: 'pro' } },
      success_url: `${appUrl}${returnPath}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}${returnPath}?cancelled=1`,
    };
    await prisma.proCheckoutAttempt.createMany({
      data: [{ userId, generation, parameters: parameters as unknown as Prisma.InputJsonValue }],
      skipDuplicates: true,
    });
    const attempt = await prisma.proCheckoutAttempt.findUnique({ where: { userId } });
    if (!attempt) continue;
    const frozen = attempt.parameters as unknown as Stripe.Checkout.SessionCreateParams;
    const frozenLine = frozen.line_items?.[0];
    if (!local && frozenLine?.price && frozenLine.price !== priceId) {
      return { kind: 'needs_reconciliation' };
    }
    if (!sameLineItem(frozenLine, lineItem)) {
      // The player now sees a different currency or amount than the frozen
      // attempt: retire an unpaid session and start a fresh generation, so
      // the price shown is the price charged. A paid one is left alone.
      if (attempt.stripeSessionId) {
        const prior = await stripe.checkout.sessions.retrieve(attempt.stripeSessionId);
        if (prior.status === 'complete' && !(await subscriptionEnded(stripe, prior))) {
          return { kind: 'processing' };
        }
        if (prior.status === 'open') {
          try {
            await stripe.checkout.sessions.expire(prior.id);
          } catch {
            // Already expired or completing: the fresh generation is still safe.
          }
        }
      }
      await prisma.proCheckoutAttempt.deleteMany({
        where: { userId, generation: attempt.generation },
      });
      continue;
    }

    // Stripe may prune idempotency records after 24h. An unresolved attempt
    // older than 23h must be reconciled, never blindly submitted a second time.
    if (!attempt.stripeSessionId && Date.now() - attempt.createdAt.getTime() >= 23 * 3_600_000) {
      return { kind: 'needs_reconciliation' };
    }
    let sessionId = attempt.stripeSessionId;
    if (!sessionId) {
      const created = await stripe.checkout.sessions.create(
        attempt.parameters as unknown as Stripe.Checkout.SessionCreateParams,
        { idempotencyKey: `wikidecks-pro-${attempt.generation}` },
      );
      sessionId = created.id;
      await prisma.proCheckoutAttempt.updateMany({
        where: { userId, generation: attempt.generation },
        data: { stripeSessionId: sessionId },
      });
    }
    // Retrieve current state: a cached idempotent create response can still
    // say "open" after another tab has completed the same session.
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.status === 'open' && session.url) return { kind: 'ready', session };
    let replaceable = session.status === 'expired';
    if (session.status === 'complete') replaceable = await subscriptionEnded(stripe, session);
    if (!replaceable) return { kind: 'processing' };
    await prisma.proCheckoutAttempt.deleteMany({
      where: { userId, generation: attempt.generation },
    });
  }
  return { kind: 'processing' };
}

/** Whether the subscription a finished checkout started is over, so that a new one may be sold. */
async function subscriptionEnded(stripe: Stripe, session: Stripe.Checkout.Session) {
  const id =
    typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
  if (!id) return false;
  const subscription = await stripe.subscriptions.retrieve(id);
  return ['canceled', 'incomplete_expired'].includes(subscription.status);
}
