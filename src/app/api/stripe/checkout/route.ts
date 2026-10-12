/**
 * app/api/stripe/checkout/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/stripe/checkout` - start a Stripe Checkout Session.
 *
 * Body:
 *   { "kind": "coins", "bundleId": "coins-5500" }   one-time coin purchase
 *   { "kind": "packs" }                             10 stockpiled boosters, $1.99 USD
 *   { "kind": "pro" }                               $9.99 USD/month subscription
 *
 * Returns `{ sessionId, url }`. The client redirects to `url`; no card data
 * ever touches our servers.
 *
 * ## Trust boundaries
 *
 * Prices come from `products.ts`, never from the request - a client that
 * could name its own price would pay $0.01 for a vault. The `userId` in
 * metadata comes from the session, not the body, so a purchase cannot be
 * redirected to another account.
 *
 * Coins, packs and PRO status are granted by the webhook, not here: returning
 * from Checkout proves nothing (the tab can be closed, the payment can fail
 * afterwards). See `../webhook/route.ts`.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isProTier, PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import {
  getAppUrl,
  getCheckoutIntegrationIdentifier,
  getCoinBundle,
  getProPriceId,
  getStripe,
  COIN_BUNDLES,
  PACK_RECHARGE_LABEL,
  PACK_RECHARGE_PACKS,
  PACK_RECHARGE_PRICE_CENTS,
  STRIPE_CURRENCY,
} from '@/lib/stripe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface CheckoutBody {
  kind?: unknown;
  bundleId?: unknown;
}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to check out.', 401);
  }

  let body: CheckoutBody;
  try {
    body = (await request.json()) as CheckoutBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const kind =
    body.kind === 'pro'
      ? 'pro'
      : body.kind === 'packs'
        ? 'packs'
        : body.kind === 'coins'
          ? 'coins'
          : null;
  if (!kind) {
    return fail('kind must be "coins", "packs" or "pro".', 400);
  }

  let stripe;
  try {
    stripe = getStripe();
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Payments are not configured.', 503);
  }

  const appUrl = getAppUrl();

  try {
    // Reuse the Stripe customer across purchases so the portal, invoices and
    // subscription history all live in one place.
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        username: true,
        stripeCustomerId: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
      },
    });
    if (!user) {
      return fail('Account no longer exists.', 401);
    }

    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email,
        name: user.username,
        metadata: { userId },
      });
      customerId = customer.id;
      await prisma.user.update({ where: { id: userId }, data: { stripeCustomerId: customerId } });
    }

    if (kind === 'coins') {
      const bundleId = typeof body.bundleId === 'string' ? body.bundleId : '';
      const bundle = getCoinBundle(bundleId);
      if (!bundle) {
        return fail('Unknown coin bundle.', 400, {
          available: COIN_BUNDLES.map((entry) => entry.id),
        });
      }

      const session = await stripe.checkout.sessions.create({
        integration_identifier: getCheckoutIntegrationIdentifier(),
        mode: 'payment',
        customer: customerId,
        line_items: [
          {
            price_data: {
              currency: STRIPE_CURRENCY,
              unit_amount: bundle.priceCents,
              product_data: { name: `WikiDecks - ${bundle.label} (${bundle.coins} coins)` },
            },
            quantity: 1,
          },
        ],
        // Everything the webhook needs, from sources the client cannot forge:
        // amounts from the bundle table, identity from the session.
        metadata: { userId, kind: 'coins', bundleId: bundle.id, coins: String(bundle.coins) },
        success_url: `${appUrl}/pro/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appUrl}/pro?cancelled=1`,
      });

      return NextResponse.json({ sessionId: session.id, url: session.url }, { status: 201 });
    }

    if (kind === 'packs') {
      // Instant stockpile recharge: 10 boosters for $1.99 USD, one-time.
      // Priced inline via `price_data` (like the coin bundles) so no
      // dashboard price id is needed; the pack count credited comes from
      // `PACK_RECHARGE_PACKS` in the webhook, never from the request.
      const session = await stripe.checkout.sessions.create({
        integration_identifier: getCheckoutIntegrationIdentifier(),
        mode: 'payment',
        customer: customerId,
        line_items: [
          {
            price_data: {
              currency: STRIPE_CURRENCY,
              unit_amount: PACK_RECHARGE_PRICE_CENTS,
              product_data: {
                name: `WikiDecks - ${PACK_RECHARGE_LABEL} (${PACK_RECHARGE_PACKS} boosters)`,
              },
            },
            quantity: 1,
          },
        ],
        metadata: { userId, kind: 'packs', packs: String(PACK_RECHARGE_PACKS) },
        success_url: `${appUrl}/pack?recharged=1`,
        cancel_url: `${appUrl}/pro?cancelled=1`,
      });

      return NextResponse.json(
        {
          sessionId: session.id,
          url: session.url,
          packs: PACK_RECHARGE_PACKS,
          priceCents: PACK_RECHARGE_PRICE_CENTS,
        },
        { status: 201 },
      );
    }

    // kind === 'pro'
    if (isProTier(user.subscriptionTier, user.subscriptionExpiresAt)) {
      return fail('You already have an active PRO subscription.', 409);
    }

    const session = await stripe.checkout.sessions.create({
      integration_identifier: getCheckoutIntegrationIdentifier(),
      mode: 'subscription',
      customer: customerId,
      line_items: [{ price: getProPriceId(), quantity: 1 }],
      metadata: { userId, kind: 'pro' },
      // Copied onto the Subscription itself so subscription.* events carry the
      // user even if the session metadata is ever unavailable.
      subscription_data: { metadata: { userId } },
      success_url: `${appUrl}/pro/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/pro?cancelled=1`,
    });

    return NextResponse.json(
      {
        sessionId: session.id,
        url: session.url,
        priceUsdMonthly: PRO_PRICE_USD_MONTHLY,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[stripe/checkout] failed:', error);
    return fail('Could not start checkout. Please try again.', 502);
  }
}
