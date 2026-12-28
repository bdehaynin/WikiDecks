/**
 * app/api/cosmetics/buy/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/cosmetics/buy` - buy a mat or room background.
 *
 * Body: `{ "cosmeticId": "mat-neon-cyberpunk" }`. Coin items deduct and
 * grant atomically; real-money items return a Stripe Checkout URL and grant
 * on webhook receipt (`kind: 'cosmetic'`). Prices come from the catalogue
 * row, never the request; PRO exclusives refuse without a live subscription.
 */

import { NextResponse } from 'next/server';
import { stripeErrorSummary } from '@/lib/stripe-error-summary';

import { COSMETICS_SHOP_OPEN } from '@/lib/cosmetics-switch';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { buyCosmetic } from '@/lib/server/cosmetics';
import { getAppUrl, getStripe } from '@/lib/stripe';
import { resolveCharge } from '@/lib/server/charge-currency';
import { PaymentHoldError } from '@/lib/server/payment-reversals';
import { PURCHASES_PAUSED_MESSAGE, purchaseLockForRequest } from '@/lib/purchases';
import { legalDetailsComplete, SALES_TERMS_VERSION } from '@/lib/legal';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** The Terms of Sale come before any payment, as in `/api/stripe/checkout`. */
class TermsRequiredError extends Error {}

export async function POST(request: Request) {
  if (!COSMETICS_SHOP_OPEN) {
    return NextResponse.json({ error: 'The shop is closed.' }, { status: 404 });
  }
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to buy cosmetics.', 401);
  }

  let body: { cosmeticId?: unknown; currency?: unknown; expectedMinor?: unknown };
  try {
    body = (await readBody(request)) as typeof body;
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const cosmeticId = typeof body.cosmeticId === 'string' ? body.cosmeticId : '';
  if (!cosmeticId) return fail('cosmeticId is required.', 400);

  try {
    const result = await buyCosmetic(
      userId,
      cosmeticId,
      async (item) => {
        const stripe = getStripe();
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: {
            email: true,
            username: true,
            stripeCustomerId: true,
            paymentHoldAt: true,
            salesTermsVersion: true,
          },
        });
        if (!user) throw new Error('Account no longer exists.');
        if (user.paymentHoldAt) throw new PaymentHoldError();
        if (user.salesTermsVersion !== SALES_TERMS_VERSION) throw new TermsRequiredError();
        let customerId = user.stripeCustomerId;
        if (!customerId) {
          const customer = await stripe.customers.create(
            { email: user.email, name: user.username, metadata: { userId } },
            { idempotencyKey: `wikidecks-customer-${userId}` },
          );
          customerId = customer.id;
          await prisma.user.update({
            where: { id: userId },
            data: { stripeCustomerId: customerId },
          });
        }
        const appUrl = getAppUrl(request.url);
        const charge = await resolveCharge(item.priceCents, body.currency, body.expectedMinor);
        // One open payment page per item: with two, it could be paid for twice.
        const open = await stripe.checkout.sessions.list({
          customer: customerId,
          status: 'open',
          limit: 100,
        });
        const same = open.data.filter((entry) => entry.metadata?.cosmeticId === item.id);
        await Promise.allSettled(same.map(({ id }) => stripe.checkout.sessions.expire(id)));
        const session = await stripe.checkout.sessions.create({
          mode: 'payment',
          adaptive_pricing: { enabled: charge.currency === 'USD' },
          customer: customerId,
          line_items: [
            {
              price_data: {
                currency: charge.currency.toLowerCase(),
                unit_amount: charge.minor,
                product_data: { name: `WikiDecks - ${item.name} (cosmetic)` },
              },
              quantity: 1,
            },
          ],
          metadata: {
            userId,
            kind: 'cosmetic',
            cosmeticId: item.id,
            termsVersion: SALES_TERMS_VERSION,
          },
          success_url: `${appUrl}/shop?bought=${item.id}`,
          cancel_url: `${appUrl}/shop?cancelled=1`,
        });
        return { sessionId: session.id, url: session.url };
      },
      // Coin items stay buyable everywhere; only Stripe items are locked.
      purchaseLockForRequest(request) ??
        (process.env.VERCEL_ENV === 'production' && !legalDetailsComplete()
          ? { code: 'PURCHASES_PAUSED', message: PURCHASES_PAUSED_MESSAGE, label: 'Coming soon' }
          : null),
    );

    switch (result.kind) {
      case 'not_found':
        return fail('Account no longer exists.', 401);
      case 'unknown_item':
        return fail('Unknown cosmetic.', 404);
      case 'already_owned':
        return fail('You already own that cosmetic.', 409, { code: 'ALREADY_OWNED' });
      case 'pro_required':
        return fail('That cosmetic is PRO exclusive.', 403, {
          code: 'PRO_REQUIRED',
          upgradeUrl: '/pro',
        });
      case 'insufficient':
        return fail('Not enough WikiCoins for that cosmetic.', 402, { required: result.required });
      case 'unpriced':
        return fail('That cosmetic is not for sale.', 400);
      case 'payments_unavailable':
        return result.code === 'PURCHASES_BLOCKED_IN_COUNTRY'
          ? fail(result.message, 403, { code: result.code })
          : fail(result.message, 503, result.code ? { code: result.code } : undefined);
      case 'stripe':
        return NextResponse.json(
          { sessionId: result.sessionId, url: result.url, cosmeticId },
          { status: 201 },
        );
      case 'ok':
        return NextResponse.json(
          { cosmeticId: result.cosmeticId, coinsRemaining: result.coinsRemaining },
          { status: 201 },
        );
    }
  } catch (error) {
    if (error instanceof PaymentHoldError) {
      return fail(error.message, 403, { code: 'PAYMENT_HOLD' });
    }
    if (error instanceof TermsRequiredError) {
      return fail('Please review and accept the Terms of Sale first.', 428, {
        code: 'TERMS_REQUIRED',
        version: SALES_TERMS_VERSION,
      });
    }
    console.error('[cosmetics/buy] failed:', stripeErrorSummary(error));
    return fail('Could not complete the purchase.', 500);
  }
}
