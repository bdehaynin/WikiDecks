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

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { buyCosmetic } from '@/lib/server/cosmetics';
import { getAppUrl, getStripe } from '@/lib/stripe';
import { resolveCharge } from '@/lib/server/charge-currency';
import { PaymentHoldError } from '@/lib/server/payment-reversals';
import { purchaseLockForRequest } from '@/lib/purchases';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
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
          select: { email: true, username: true, stripeCustomerId: true, paymentHoldAt: true },
        });
        if (!user) throw new Error('Account no longer exists.');
        if (user.paymentHoldAt) throw new PaymentHoldError();
        let customerId = user.stripeCustomerId;
        if (!customerId) {
          const customer = await stripe.customers.create({
            email: user.email,
            name: user.username,
            metadata: { userId },
          });
          customerId = customer.id;
          await prisma.user.update({
            where: { id: userId },
            data: { stripeCustomerId: customerId },
          });
        }
        const appUrl = getAppUrl(request.url);
        const charge = await resolveCharge(item.priceCents, body.currency, body.expectedMinor);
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
          metadata: { userId, kind: 'cosmetic', cosmeticId: item.id },
          success_url: `${appUrl}/shop?bought=${item.id}`,
          cancel_url: `${appUrl}/shop?cancelled=1`,
        });
        return { sessionId: session.id, url: session.url };
      },
      // Coin items stay buyable everywhere; only Stripe items are locked.
      purchaseLockForRequest(request),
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
    console.error('[cosmetics/buy] failed:', stripeErrorSummary(error));
    return fail('Could not complete the purchase.', 500);
  }
}
