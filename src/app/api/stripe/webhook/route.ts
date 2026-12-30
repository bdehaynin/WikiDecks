/**
 * app/api/stripe/webhook/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/stripe/webhook` - the only place money and PRO status are granted.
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
 * This route has no session - Stripe calls it, not the player. `stripe-signature`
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
 *   - a session refunded or disputed before its grant is never granted.
 *   - cosmetic grant: `UserCosmetic` unique pair absorbs the redelivery.
 *   - PRO gift: `ProGift.stripeSessionId` is unique, same pattern.
 *   - subscription updates: setting the same tier/expiry twice is harmless.
 *   - contract copy email: one `PurchaseReceipt` row per session, sent once;
 *     a failed send answers 500 so the retry sends it.
 *   - refunds / disputes: cumulative reversal counters, read under a row
 *     lock (see `lib/server/payment-reversals.ts`).
 *
 * A 500 (DB down) intentionally triggers a Stripe retry later; the same
 * idempotency makes that retry safe too.
 */

import { NextResponse } from 'next/server';
import { coinReason } from '@/lib/coin-ledger';
import { stripeErrorSummary } from '@/lib/stripe-error-summary';
import type Stripe from 'stripe';

import { prisma } from '@/lib/prisma';
import { BOOSTER_CAP } from '@/lib/boosters';
import {
  holdCustomer,
  reversalFraction,
  reverseCheckoutSession,
  type ReversalReason,
} from '@/lib/server/payment-reversals';
import { sendPurchaseReceipt } from '@/lib/server/purchase-receipts';
import type { PurchaseKind } from '@/lib/contract-email';
import { firstPurchaseBonus } from '@/lib/products';
import { PACK_RECHARGE_PACKS, PACK_RECHARGE_PRO_PACKS } from '@/lib/stripe';
import { mergeSubscriptionWithGift } from '@/lib/pro-gifts';
import { grantProGift } from '@/lib/server/pro-gifts';
import { lockBoosterStock } from '@/lib/server/booster-stock';
import { getStripe, getWebhookSecret } from '@/lib/stripe';

export const runtime = 'nodejs';
/** Never cache, never prerender: Stripe posts here with a raw body. */
export const dynamic = 'force-dynamic';

function ok(extra?: Record<string, unknown>) {
  return NextResponse.json({ received: true, ...extra });
}

/** Prisma errors have stable codes; their translated message is not an API. */
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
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
  // Since Basil, billing periods belong to subscription items.
  const ends = subscription.items.data
    .map((item) => item.current_period_end)
    .filter((end) => Number.isFinite(end) && end > 0);
  return ends.length ? new Date(Math.min(...ends) * 1000) : null;
}

/** What a completed session granted (now or on an earlier delivery), or null. */
type Granted = { userId: string; kind: PurchaseKind } | null;

/** The charge that paid a one-time session, in its present state. Null when nothing was charged. */
async function sessionCharge(session: Stripe.Checkout.Session): Promise<Stripe.Charge | null> {
  const paymentIntentId = idOf(session.payment_intent);
  if (!paymentIntentId) return null;
  const intent = await getStripe().paymentIntents.retrieve(paymentIntentId, {
    expand: ['latest_charge'],
  });
  return intent.latest_charge && typeof intent.latest_charge === 'object'
    ? intent.latest_charge
    : null;
}

async function handleSessionCompleted(session: Stripe.Checkout.Session): Promise<Granted> {
  // Delayed payment methods send `checkout.session.completed` before funds
  // settle. Wait for `checkout.session.async_payment_succeeded` before granting
  // an entitlement; subscriptions with no immediate charge remain eligible.
  if (session.payment_status !== 'paid' && session.payment_status !== 'no_payment_required') {
    return null;
  }

  const metadata = session.metadata ?? {};
  const userId = typeof metadata.userId === 'string' ? metadata.userId : null;
  const kind = metadata.kind;
  if (
    !userId ||
    (kind !== 'coins' &&
      kind !== 'packs' &&
      kind !== 'cosmetic' &&
      kind !== 'pro' &&
      kind !== 'pro_gift')
  ) {
    console.warn('[stripe/webhook] session without usable metadata:', session.id);
    return null;
  }

  if (kind === 'coins') {
    const coins = Number.parseInt(metadata.coins ?? '', 10);
    if (!Number.isInteger(coins) || coins <= 0) {
      console.warn('[stripe/webhook] coin session with bad amount:', session.id);
      return null;
    }

    // One transaction: the unique insert wins exactly once, so a redelivery
    // can never credit twice. P2002 (unique violation) means "already done".
    try {
      await prisma.$transaction(async (tx) => {
        // Locked first: two payments confirmed together must not both be the first purchase.
        await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
        const earlier = await tx.coinPurchase.count({ where: { userId } });
        const credited = coins + firstPurchaseBonus(metadata.bundleId, coins, earlier === 0);
        await tx.coinPurchase.create({
          data: {
            userId,
            stripeSessionId: session.id,
            // The bonus included, so that a refund takes back all of it.
            coins: credited,
            amountCents: session.amount_total ?? 0,
            currency: (session.currency ?? 'usd').toLowerCase(),
          },
        });
        await tx.user.update({
          where: { id: userId },
          data: {
            coins: { increment: credited },
            coinReason: coinReason('coins_bought', session.id),
          },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { userId, kind }; // Redelivery of an already-credited purchase.
      }
      throw error;
    }
    return { userId, kind };
  }

  if (kind === 'packs') {
    // Instant booster recharge: credit PACK_RECHARGE_PACKS stockpiled packs,
    // capped at BOOSTER_CAP, and its PRO pack. The counts come from the server table, never
    // from session metadata - a forged `packs` value buys nothing extra.
    try {
      await prisma.$transaction(async (tx) => {
        // Only what fits under the cap is recorded, so that a refund takes back what the
        // purchase added and none of the packs the player already had.
        const stock = await lockBoosterStock(tx, userId);
        if (!stock) throw new Error('Recharge account no longer exists.');
        const packs = Math.max(0, Math.min(PACK_RECHARGE_PACKS, BOOSTER_CAP - stock.available));
        await tx.packRecharge.create({
          data: {
            userId,
            stripeSessionId: session.id,
            packs,
            proPacks: PACK_RECHARGE_PRO_PACKS,
            amountCents: session.amount_total ?? 0,
            currency: (session.currency ?? 'usd').toLowerCase(),
          },
        });
        await tx.user.update({
          where: { id: userId },
          data: {
            freeBoosters: stock.available + packs,
            proPackCredits: { increment: PACK_RECHARGE_PRO_PACKS },
            lastPackRefillAt: stock.lastPackRefillAt,
          },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { userId, kind }; // Redelivery of an already-credited recharge.
      }
      throw error;
    }
    return { userId, kind };
  }

  // kind === 'cosmetic': grant ownership, idempotent on the unique pair.
  if (kind === 'cosmetic') {
    const cosmeticId = typeof metadata.cosmeticId === 'string' ? metadata.cosmeticId : '';
    if (!cosmeticId) {
      console.warn('[stripe/webhook] cosmetic session without cosmeticId:', session.id);
      return null;
    }
    try {
      await prisma.userCosmetic.create({ data: { userId, cosmeticId } });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { userId, kind }; // Redelivery of an already-granted cosmetic.
      }
      throw error;
    }
    return { userId, kind };
  }

  if (kind === 'pro_gift') {
    const outcome = await grantProGift(session);
    if (outcome === 'invalid') {
      console.warn('[stripe/webhook] gift session with bad metadata:', session.id);
      return null;
    }
    // Granted now or on an earlier delivery: the buyer gets the contract copy.
    return { userId, kind };
  }

  // kind === 'pro': activate from the subscription Stripe just created.
  const stripe = getStripe();
  const subscriptionId =
    typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
  if (!subscriptionId) {
    console.warn('[stripe/webhook] pro session without subscription:', session.id);
    return null;
  }
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  await handleSubscriptionUpdated(subscription);
  return { userId, kind };
}

/**
 * Email the copy of the contract the Terms of Sale promise. Runs after the
 * grant, on every delivery, and sends once per session; a failed send throws
 * so Stripe retries (see `lib/server/purchase-receipts.ts`).
 */
async function completeSession(
  session: Stripe.Checkout.Session,
  event: Stripe.Event,
  requestUrl: string,
) {
  // A refund or dispute can arrive before the grant, when an earlier delivery failed. It found
  // nothing to take back then: hand out nothing now, or only the share still paid for.
  const paid = session.payment_status === 'paid' && session.metadata?.kind !== 'pro';
  const charge = paid ? await sessionCharge(session) : null;
  if (charge && (charge.disputed || (charge.amount > 0 && charge.refunded))) {
    console.warn('[stripe/webhook] session already refunded or disputed:', session.id);
    return;
  }
  const granted = await handleSessionCompleted(session);
  if (!granted) return;
  if (charge && charge.amount_refunded > 0) await handleReversal(getStripe(), charge, 'refund');
  await sendPurchaseReceipt({
    session,
    userId: granted.userId,
    kind: granted.kind,
    paidAt: new Date(event.created * 1000),
    requestUrl,
  });
}

function isLiveSubscription(subscription: Stripe.Subscription): boolean {
  return subscription.status === 'active' || subscription.status === 'trialing';
}

async function handleSubscriptionUpdated(subscription: Stripe.Subscription) {
  const userId = await findUserForSubscription(subscription);
  if (!userId) {
    console.warn('[stripe/webhook] subscription event for unknown user:', subscription.id);
    return;
  }

  const stripe = getStripe();
  const customerId =
    typeof subscription.customer === 'string' ? subscription.customer : subscription.customer?.id;
  // Compare-and-set the identity after external reads. If another delivery
  // adopts a replacement subscription while we reconcile the old one, retry
  // rather than overwriting its entitlement with the stale cancellation.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { stripeSubscriptionId: true, stripeCustomerId: true, giftedProUntil: true },
    });
    if (!user) {
      // Paid from a checkout left open while the account was deleted: nobody is left to use it
      // or to cancel it, so it must not renew.
      if (subscription.livemode && isLiveSubscription(subscription)) {
        await stripe.subscriptions.cancel(subscription.id);
        console.error('[stripe/webhook] cancelled PRO of a deleted account:', subscription.id);
      }
      return;
    }
    if (customerId && user.stripeCustomerId && customerId !== user.stripeCustomerId) {
      console.warn('[stripe/webhook] subscription customer mismatch:', subscription.id);
      return;
    }
    let current = subscription;
    if (user.stripeSubscriptionId && user.stripeSubscriptionId !== subscription.id) {
      const tracked = await stripe.subscriptions.retrieve(user.stripeSubscriptionId);
      if (isLiveSubscription(tracked)) current = tracked;
    }
    if (!isLiveSubscription(current) && customerId) {
      const candidates = await stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 100,
      });
      const replacement = candidates.data.find(
        (candidate) => isLiveSubscription(candidate) && candidate.metadata.userId === userId,
      );
      if (replacement) current = replacement;
      else if (candidates.has_more) throw new Error('Subscription history needs reconciliation.');
    }
    const expiresAt = periodEnd(current);
    const live = isLiveSubscription(current);
    if (live && !expiresAt) throw new Error('Subscription has no billing period.');
    // A gifted PRO period outlives a cancelled subscription, and a paid
    // period is never shortened by an earlier-ending gift.
    const merged = mergeSubscriptionWithGift({
      live,
      periodEnd: expiresAt,
      giftedProUntil: user.giftedProUntil,
    });
    const applied = await prisma.user.updateMany({
      // The gift end is part of the compare-and-set: a gift granted while
      // this event was reconciled makes the write retry with the new value.
      where: {
        id: userId,
        stripeSubscriptionId: user.stripeSubscriptionId,
        giftedProUntil: user.giftedProUntil,
      },
      data: {
        stripeSubscriptionId: current.id,
        subscriptionTier: merged.subscriptionTier,
        ...(merged.subscriptionExpiresAt
          ? { subscriptionExpiresAt: merged.subscriptionExpiresAt }
          : {}),
        ...(customerId && !user.stripeCustomerId ? { stripeCustomerId: customerId } : {}),
      },
    });
    if (applied.count === 1) return;
  }
  throw new Error('Subscription identity changed during reconciliation.');
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  await handleSubscriptionUpdated(subscription);
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : value.id;
}

/**
 * Money went back (refund or dispute): take back what the charge bought.
 * Charges from Checkout map to their session by payment intent; a charge
 * with no session (a PRO renewal invoice) can only be held, on dispute.
 */
async function handleReversal(
  stripe: Stripe,
  charge: Pick<Stripe.Charge, 'id' | 'amount' | 'amount_refunded' | 'payment_intent' | 'customer'>,
  reason: ReversalReason,
) {
  const paymentIntentId = idOf(charge.payment_intent);
  const sessions = paymentIntentId
    ? await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 })
    : null;
  const session = sessions?.data[0];
  if (!session) {
    const customerId = idOf(charge.customer);
    if (reason === 'dispute' && customerId) {
      const userId = await holdCustomer(customerId);
      console.warn('[stripe/webhook] disputed charge without a checkout session', {
        charge: charge.id,
        held: Boolean(userId),
      });
    }
    return;
  }
  const outcome = await reverseCheckoutSession(session, reversalFraction(charge, reason), reason);
  if (outcome.reversed > 0 || outcome.held) {
    console.warn('[stripe/webhook] payment reversed', { charge: charge.id, reason, ...outcome });
  }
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

  // Signature validity proves the sender, but also pin the account mode to
  // the deployment before any ownership or balance mutations occur.
  if (
    (process.env.VERCEL_ENV === 'preview' && event.livemode !== false) ||
    (process.env.VERCEL_ENV === 'production' && event.livemode !== true)
  ) {
    return NextResponse.json(
      { error: 'Payment mode does not match this environment.' },
      { status: 400 },
    );
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
        await completeSession(event.data.object as Stripe.Checkout.Session, event, request.url);
        break;
      case 'checkout.session.async_payment_succeeded':
        await completeSession(event.data.object as Stripe.Checkout.Session, event, request.url);
        break;
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
        // Fetch current state so a delayed snapshot cannot restore stale access.
        await handleSubscriptionUpdated(
          await stripe.subscriptions.retrieve((event.data.object as Stripe.Subscription).id),
        );
        break;
      case 'invoice.paid':
      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const subscription = invoice.parent?.subscription_details?.subscription;
        const id = typeof subscription === 'string' ? subscription : subscription?.id;
        if (id) await handleSubscriptionUpdated(await stripe.subscriptions.retrieve(id));
        break;
      }
      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;
      case 'charge.refunded':
        await handleReversal(stripe, event.data.object as Stripe.Charge, 'refund');
        break;
      case 'charge.dispute.created':
      case 'charge.dispute.funds_withdrawn': {
        // A dispute carries the charge id only; fetch it for the amounts and customer.
        const dispute = event.data.object as Stripe.Dispute;
        // An inquiry: the bank only asks a question, and no money has moved. If it becomes a
        // dispute, the withdrawal has its own event.
        if (dispute.status.startsWith('warning_')) break;
        const chargeId = idOf(dispute.charge);
        if (chargeId)
          await handleReversal(stripe, await stripe.charges.retrieve(chargeId), 'dispute');
        break;
      }
      default:
        // Explicitly ignored (other invoice and charge events). Logging the type keeps
        // the door open without pretending to handle it.
        console.warn(`[stripe/webhook] unhandled event type: ${event.type}`);
        break;
    }
    return ok({ type: event.type });
  } catch (error) {
    // 500 -> Stripe retries later. Safe: every handler above is idempotent.
    console.error('[stripe/webhook] handler failed:', stripeErrorSummary(error));
    return NextResponse.json({ error: 'Webhook handling failed.' }, { status: 500 });
  }
}
