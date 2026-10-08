/**
 * app/api/stripe/webhook/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/stripe/webhook` — the only place money and PRO status are granted.
 *
 * ## Why the webhook, not the checkout return
 *
 * A redirect back to `/pro/success` proves the player *visited* Stripe, not
 * that money moved: tabs close, payments fail asynchronously, trials convert
 * later. The webhook is Stripe telling us the ledger changed, so it is the
 * only trustworthy trigger.
 *
 * ## Signature verification is the authentication
 *
 * This route has no session — Stripe calls it, not the player. `stripe-signature`
 * checked against `STRIPE_WEBHOOK_SECRET` is what stops anyone from POSTing
 * fake "payment succeeded" events. The raw body must reach the check
 * byte-identical, so this handler reads `req.text()` and never parses JSON
 * first: even re-serialising would break the signature.
 *
 * ## Retries are safe by construction
 *
 * Stripe redelivers until it sees a 2xx, so every handler below must tolerate
 * repeats:
 *   - coin credit: `CoinPurchase.stripeSessionId` is unique; the second
 *     delivery hits the constraint and becomes a no-op inside one transaction.
 *   - pack recharge: same pattern on `PackRecharge.stripeSessionId`.
 *   - cosmetic grant: `UserCosmetic` unique pair absorbs the redelivery.
 *   - subscription updates: setting the same tier/expiry twice is harmless.
 *
 * A 500 (DB down) intentionally triggers a Stripe retry later; the same
 * idempotency makes that retry safe too.
 */

import { NextResponse } from 'next/server';
import type Stripe from 'stripe';

import { prisma } from '@/lib/prisma';
import { BOOSTER_CAP } from '@/lib/boosters';
import { PACK_RECHARGE_PACKS } from '@/lib/stripe';
import { getStripe, getWebhookSecret } from '@/lib/stripe';

export const runtime = 'nodejs';
/** Never cache, never prerender: Stripe posts here with a raw body. */
export const dynamic = 'force-dynamic';

function ok(extra?: Record<string, unknown>) {
  return NextResponse.json({ received: true, ...extra });
}

/** Resolve the player for a subscription event: metadata first, customer second. */
async function findUserForSubscription(subscription: Stripe.Subscription): Promise<string | null> {
  const fromMetadata = subscription.metadata?.userId;
  if (typeof fromMetadata === 'string' && fromMetadata.length > 0) {
    return fromMetadata;
  }
  const customerId =
    typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id;
  if (!customerId) return null;
  const user = await prisma.user.findUnique({
    where: { stripeCustomerId: customerId },
    select: { id: true },
  });
  return user?.id ?? null;
}

function periodEnd(subscription: Stripe.Subscription): Date | null {
  // `current_period_end` is a Unix timestamp in seconds.
  const end = (subscription as unknown as { current_period_end?: unknown }).current_period_end;
  if (typeof end !== 'number' || !Number.isFinite(end)) return null;
  return new Date(end * 1000);
}

async function handleSessionCompleted(session: Stripe.Checkout.Session) {
  const metadata = session.metadata ?? {};
  const userId = typeof metadata.userId === 'string' ? metadata.userId : null;
  const kind = metadata.kind;
  if (!userId || (kind !== 'coins' && kind !== 'packs' && kind !== 'cosmetic' && kind !== 'pro')) {
    console.warn('[stripe/webhook] session without usable metadata:', session.id);
    return;
  }

  if (kind === 'coins') {
    const coins = Number.parseInt(metadata.coins ?? '', 10);
    if (!Number.isInteger(coins) || coins <= 0) {
      console.warn('[stripe/webhook] coin session with bad amount:', session.id);
      return;
    }

    // One transaction: the unique insert wins exactly once, so a redelivery
    // can never credit twice. P2002 (unique violation) means "already done".
    try {
      await prisma.$transaction(async (tx) => {
        await tx.coinPurchase.create({
          data: {
            userId,
            stripeSessionId: session.id,
            coins,
            amountCents: session.amount_total ?? 0,
            currency: (session.currency ?? 'cad').toLowerCase(),
          },
        });
        await tx.user.update({
          where: { id: userId },
          data: { coins: { increment: coins } },
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('Unique constraint')) {
        return; // Redelivery of an already-credited purchase.
      }
      throw error;
    }
    return;
  }

  if (kind === 'packs') {
    // Instant booster recharge: credit PACK_RECHARGE_PACKS stockpiled packs,
    // capped at BOOSTER_CAP. The count comes from the server table, never
    // from session metadata — a forged `packs` value buys nothing extra.
    try {
      await prisma.$transaction(async (tx) => {
        await tx.packRecharge.create({
          data: {
            userId,
            stripeSessionId: session.id,
            packs: PACK_RECHARGE_PACKS,
            amountCents: session.amount_total ?? 0,
            currency: (session.currency ?? 'cad').toLowerCase(),
          },
        });
        const holder = await tx.user.findUnique({
          where: { id: userId },
          select: { freeBoosters: true },
        });
        await tx.user.update({
          where: { id: userId },
          data: {
            freeBoosters: Math.min(BOOSTER_CAP, (holder?.freeBoosters ?? 0) + PACK_RECHARGE_PACKS),
          },
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('Unique constraint')) {
        return; // Redelivery of an already-credited recharge.
      }
      throw error;
    }
    return;
  }

  // kind === 'cosmetic': grant ownership, idempotent on the unique pair.
  if (kind === 'cosmetic') {
    const cosmeticId = typeof metadata.cosmeticId === 'string' ? metadata.cosmeticId : '';
    if (!cosmeticId) {
      console.warn('[stripe/webhook] cosmetic session without cosmeticId:', session.id);
      return;
    }
    try {
      await prisma.userCosmetic.create({ data: { userId, cosmeticId } });
    } catch (error) {
      if (error instanceof Error && error.message.includes('Unique constraint')) {
        return; // Redelivery of an already-granted cosmetic.
      }
      throw error;
    }
    return;
  }

  // kind === 'pro': activate from the subscription Stripe just created.
  const stripe = getStripe();
  const subscriptionId =
    typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
  if (!subscriptionId) {
    console.warn('[stripe/webhook] pro session without subscription:', session.id);
    return;
  }
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const expiresAt = periodEnd(subscription) ?? new Date(Date.now() + 30 * 86_400_000);
  const customerId =
    typeof session.customer === 'string' ? session.customer : (session.customer?.id ?? null);

  await prisma.user.update({
    where: { id: userId },
    data: {
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: expiresAt,
      ...(customerId ? { stripeCustomerId: customerId } : {}),
    },
  });
}

async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  const userId = await findUserForSubscription(subscription);
  if (!userId) {
    console.warn('[stripe/webhook] subscription event for unknown user:', subscription.id);
    return;
  }

  const expiresAt = periodEnd(subscription);
  const live = subscription.status === 'active' || subscription.status === 'trialing';

  // A cancel-at-period-end subscription stays `active` until the period ends,
  // so perks correctly survive until the paid time runs out.
  await prisma.user.update({
    where: { id: userId },
    data: {
      subscriptionTier: live ? 'PRO' : 'FREE',
      ...(expiresAt ? { subscriptionExpiresAt: expiresAt } : {}),
    },
  });
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  const userId = await findUserForSubscription(subscription);
  if (!userId) {
    console.warn('[stripe/webhook] deleted subscription for unknown user:', subscription.id);
    return;
  }

  // Tier drops immediately; the old expiry stays as a receipt of when PRO ended.
  await prisma.user.update({
    where: { id: userId },
    data: { subscriptionTier: 'FREE' },
  });
}

export async function POST(request: Request) {
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Missing Stripe signature.' }, { status: 400 });
  }

  let stripe;
  let secret;
  try {
    stripe = getStripe();
    secret = getWebhookSecret();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Payments are not configured.' },
      { status: 503 },
    );
  }

  // Raw bytes, verbatim: any parsing/re-serialization would invalidate the HMAC.
  const rawBody = await request.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    // Wrong secret, forged body, or test-mode mismatch. 400 without detail:
    // the failure itself is the signal, and the body is attacker-controlled.
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 400 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
        await handleSessionCompleted(event.data.object as Stripe.Checkout.Session);
        break;
      case 'customer.subscription.updated':
        await handleSubscriptionUpdated(event.data.object as Stripe.Subscription);
        break;
      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;
      default:
        // Explicitly ignored (invoices, disputes, ...). Logging the type keeps
        // the door open without pretending to handle it.
        console.warn(`[stripe/webhook] unhandled event type: ${event.type}`);
        break;
    }
    return ok({ type: event.type });
  } catch (error) {
    // 500 -> Stripe retries later. Safe: every handler above is idempotent.
    console.error('[stripe/webhook] handler failed:', error);
    return NextResponse.json({ error: 'Webhook handling failed.' }, { status: 500 });
  }
}
