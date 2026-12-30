/**
 * app/api/stripe/checkout/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/stripe/checkout` - start a Stripe Checkout Session.
 *
 * Body:
 *   { "kind": "coins", "bundleId": "coins-2500" }   one-time coin purchase
 *   { "kind": "packs" }                             10 stockpiled boosters, $1.99 USD
 *   { "kind": "pro" }                               $7.99 USD/month subscription
 *   { "kind": "pro_gift", "months": 3, "recipientId": "..." }
 *                                                   one-time PRO gift for a friend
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
import { stripeErrorSummary } from '@/lib/stripe-error-summary';

import { getCurrentUserId } from '@/lib/auth/session';
import { PAYMENT_HOLD_MESSAGE } from '@/lib/server/payment-reversals';
import { prisma } from '@/lib/prisma';
import { isProTier, limitsForUser, PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import { BOOSTER_CAP, computeBoosters } from '@/lib/boosters';
import { getOrCreateProCheckout } from '@/lib/server/pro-checkout';
import { checkGiftRecipient } from '@/lib/server/pro-gifts';
import {
  cleanGiftNote,
  getProGiftOption,
  giftDurationLabel,
  PRO_GIFT_OPTIONS,
} from '@/lib/pro-gifts';
import { PriceChangedError, resolveCharge } from '@/lib/server/charge-currency';
import { PURCHASES_PAUSED_MESSAGE, purchaseLockForRequest } from '@/lib/purchases';
import { FIRST_PURCHASE_BUNDLE_ID, firstPurchaseBonus } from '@/lib/products';
import { legalDetailsComplete, SALES_TERMS_VERSION } from '@/lib/legal';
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
  PACK_RECHARGE_PRO_PACKS,
} from '@/lib/stripe';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface CheckoutBody {
  returnTo?: unknown;
  kind?: unknown;
  bundleId?: unknown;
  currency?: unknown;
  expectedMinor?: unknown;
  months?: unknown;
  recipientId?: unknown;
  note?: unknown;
}

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  // Paused everywhere (503), or never sold in the visitor's country (403):
  // decided from Vercel's geolocation header, not from anything the client says.
  const lock = purchaseLockForRequest(request);
  if (lock) {
    return fail(lock.message, lock.code === 'PURCHASES_PAUSED' ? 503 : 403, { code: lock.code });
  }
  // Production never sells while the legal pages still lack seller details.
  if (process.env.VERCEL_ENV === 'production' && !legalDetailsComplete()) {
    console.error('[stripe/checkout] refused: seller details in src/lib/legal.ts are incomplete');
    return fail(PURCHASES_PAUSED_MESSAGE, 503, { code: 'PURCHASES_PAUSED' });
  }

  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to check out.', 401);
  }

  let body: CheckoutBody;
  try {
    body = (await readBody(request)) as CheckoutBody;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const kind =
    body.kind === 'pro'
      ? 'pro'
      : body.kind === 'pro_gift'
        ? 'pro_gift'
        : body.kind === 'packs'
          ? 'packs'
          : body.kind === 'coins'
            ? 'coins'
            : null;
  if (!kind) {
    return fail('kind must be "coins", "packs", "pro" or "pro_gift".', 400);
  }

  let stripe;
  try {
    stripe = getStripe();
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'Payments are not configured.', 503);
  }

  const appUrl = getAppUrl(request.url);
  const returnPath = body.returnTo === '/settings' ? '/settings' : '/pro';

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
        paymentHoldAt: true,
        salesTermsVersion: true,
        freeBoosters: true,
        lastPackRefillAt: true,
      },
    });
    if (!user) {
      return fail('Account no longer exists.', 401);
    }
    if (user.paymentHoldAt) {
      return fail(PAYMENT_HOLD_MESSAGE, 403, { code: 'PAYMENT_HOLD' });
    }
    // The player must accept the current Terms of Sale (and ask for immediate
    // delivery) before paying; the client shows the terms and retries.
    if (user.salesTermsVersion !== SALES_TERMS_VERSION) {
      return fail('Please review and accept the Terms of Sale first.', 428, {
        code: 'TERMS_REQUIRED',
        version: SALES_TERMS_VERSION,
      });
    }

    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create(
        {
          email: user.email,
          name: user.username,
          metadata: { userId },
        },
        // Two tabs may both observe an empty customer id before either saves
        // it. Stripe converges their creates on one customer instead of
        // splitting this player's invoices and subscriptions across accounts.
        { idempotencyKey: `wikidecks-customer-${userId}` },
      );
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

      const charge = await resolveCharge(bundle.priceCents, body.currency, body.expectedMinor);
      // Said on the payment page, granted by the webhook, which checks again under a lock.
      const earlierPurchases =
        bundle.id === FIRST_PURCHASE_BUNDLE_ID
          ? await prisma.coinPurchase.count({ where: { userId } })
          : 1;
      const bonus = firstPurchaseBonus(bundle.id, bundle.coins, earlierPurchases === 0);
      const session = await stripe.checkout.sessions.create({
        integration_identifier: getCheckoutIntegrationIdentifier(),
        mode: 'payment',
        adaptive_pricing: { enabled: charge.currency === 'USD' },
        customer: customerId,
        line_items: [
          {
            price_data: {
              currency: charge.currency.toLowerCase(),
              unit_amount: charge.minor,
              product_data: {
                name: `WikiDecks - ${bundle.label}`,
                ...(bonus > 0
                  ? {
                      description: `First purchase bonus: ${bonus.toLocaleString('en-US')} extra WikiCoins, once per player.`,
                    }
                  : {}),
              },
            },
            quantity: 1,
          },
        ],
        // Everything the webhook needs, from sources the client cannot forge:
        // amounts from the bundle table, identity from the session.
        metadata: {
          userId,
          kind: 'coins',
          bundleId: bundle.id,
          coins: String(bundle.coins),
          termsVersion: SALES_TERMS_VERSION,
        },
        success_url: `${appUrl}${returnPath}?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appUrl}${returnPath}?cancelled=1`,
      });

      return NextResponse.json({ sessionId: session.id, url: session.url }, { status: 201 });
    }

    if (kind === 'packs') {
      // A full stockpile would discard every pack of the recharge (credits stop at the cap), so
      // it is not sold until the player has opened some.
      const held = computeBoosters(
        user.freeBoosters,
        user.lastPackRefillAt,
        Date.now(),
        limitsForUser(user).freePackCooldownMs,
      ).available;
      if (held >= BOOSTER_CAP) {
        return fail(
          `You already hold ${BOOSTER_CAP} packs, the most you can keep. Open some first, or the recharge would be lost.`,
          409,
          { code: 'BOOSTERS_FULL' },
        );
      }
      // Instant stockpile recharge: 10 boosters and a PRO pack for $1.99 USD, one-time.
      // Priced inline via `price_data` (like the coin bundles) so no
      // dashboard price id is needed; the pack count credited comes from
      // `PACK_RECHARGE_PACKS` in the webhook, never from the request.
      const charge = await resolveCharge(
        PACK_RECHARGE_PRICE_CENTS,
        body.currency,
        body.expectedMinor,
      );
      const session = await stripe.checkout.sessions.create({
        integration_identifier: getCheckoutIntegrationIdentifier(),
        mode: 'payment',
        adaptive_pricing: { enabled: charge.currency === 'USD' },
        customer: customerId,
        line_items: [
          {
            price_data: {
              currency: charge.currency.toLowerCase(),
              unit_amount: charge.minor,
              product_data: {
                name: `WikiDecks - ${PACK_RECHARGE_LABEL} (${PACK_RECHARGE_PACKS} boosters + ${PACK_RECHARGE_PRO_PACKS} PRO pack)`,
              },
            },
            quantity: 1,
          },
        ],
        metadata: {
          userId,
          kind: 'packs',
          packs: String(PACK_RECHARGE_PACKS),
          termsVersion: SALES_TERMS_VERSION,
        },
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

    if (kind === 'pro_gift') {
      // One-time payment for a friend's PRO. Months and price come from the
      // gift table; the recipient must be an accepted friend without a paid
      // subscription. The webhook grants it (see `lib/server/pro-gifts.ts`).
      const option = getProGiftOption(body.months);
      if (!option) {
        return fail('Unknown gift length.', 400, {
          available: PRO_GIFT_OPTIONS.map((entry) => entry.months),
        });
      }
      const check = await checkGiftRecipient(userId, body.recipientId);
      if (!check.ok) return fail(check.message, check.status);
      const charge = await resolveCharge(option.priceCents, body.currency, body.expectedMinor);
      const duration = giftDurationLabel(option.months);
      const note = cleanGiftNote(body.note);
      const session = await stripe.checkout.sessions.create({
        integration_identifier: getCheckoutIntegrationIdentifier(),
        mode: 'payment',
        adaptive_pricing: { enabled: charge.currency === 'USD' },
        customer: customerId,
        line_items: [
          {
            price_data: {
              currency: charge.currency.toLowerCase(),
              unit_amount: charge.minor,
              product_data: {
                name: `WikiDecks PRO, ${duration} (gift)`,
                description: `Gifted to ${check.recipient.username}`,
              },
            },
            quantity: 1,
          },
        ],
        metadata: {
          userId,
          kind: 'pro_gift',
          recipientId: check.recipient.id,
          months: String(option.months),
          ...(note ? { note } : {}),
          termsVersion: SALES_TERMS_VERSION,
        },
        success_url: `${appUrl}/pro?gift=sent&to=${encodeURIComponent(check.recipient.username)}`,
        cancel_url: `${appUrl}/pro?cancelled=1`,
      });

      return NextResponse.json(
        { sessionId: session.id, url: session.url, months: option.months },
        { status: 201 },
      );
    }

    // kind === 'pro'
    if (isProTier(user.subscriptionTier, user.subscriptionExpiresAt)) {
      return fail('You already have an active PRO subscription.', 409);
    }

    const charge = await resolveCharge(
      Math.round(PRO_PRICE_USD_MONTHLY * 100),
      body.currency,
      body.expectedMinor,
    );
    const checkout = await getOrCreateProCheckout({
      stripe,
      userId,
      customerId,
      priceId: getProPriceId(),
      appUrl,
      returnPath,
      charge,
    });
    if (checkout.kind === 'active')
      return fail(
        'You already have an active PRO subscription. Refresh your account or manage billing.',
        409,
      );
    if (checkout.kind === 'needs_reconciliation')
      return fail(
        'We are still checking your last payment. Please contact support before you buy again.',
        409,
        { code: 'CHECKOUT_RECONCILIATION_REQUIRED' },
      );
    if (checkout.kind !== 'ready')
      return fail(
        'Your subscription checkout is already processing. Please refresh your account shortly.',
        409,
        { code: 'CHECKOUT_PROCESSING' },
      );
    const session = checkout.session;

    return NextResponse.json(
      {
        sessionId: session.id,
        url: session.url,
        priceUsdMonthly: PRO_PRICE_USD_MONTHLY,
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof PriceChangedError) {
      return fail(error.message, 409, { code: 'PRICE_CHANGED' });
    }
    console.error('[stripe/checkout] failed:', stripeErrorSummary(error));
    return fail('Could not start checkout. Please try again.', 502);
  }
}
