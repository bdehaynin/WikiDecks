/**
 * app/api/stripe/portal/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/stripe/portal` - Customer Portal link for managing PRO.
 *
 * Returns `{ url }` for the Stripe Customer Portal, where the player can
 * update payment details or cancel. Cancellation itself is processed by the
 * webhook (`customer.subscription.deleted`); this route only hands out the
 * link, so there is exactly one place where subscription state changes.
 *
 * 409 when PRO came as a gift, and when the account has never checked out: without a Stripe customer
 * there is nothing to manage, and sending them to a generic Stripe page
 * would be a dead end - the client routes those users to /pro instead.
 */

import { NextResponse } from 'next/server';
import { stripeErrorSummary } from '@/lib/stripe-error-summary';

import { getCurrentUserId } from '@/lib/auth/session';
import { formatDate } from '@/lib/format';
import { prisma } from '@/lib/prisma';
import { isProTier } from '@/lib/pro';
import { getAppUrl, getStripe } from '@/lib/stripe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  let stripe;
  try {
    stripe = getStripe();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Payments are not configured.' },
      { status: 503 },
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { stripeCustomerId: true, subscriptionTier: true, subscriptionExpiresAt: true },
  });

  if (!user) {
    return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
  }
  if (!user.stripeCustomerId) {
    const until = user.subscriptionExpiresAt;
    if (until && isProTier(user.subscriptionTier, until)) {
      return NextResponse.json(
        { error: `Your PRO was a gift and ends on ${formatDate(until)}.`, code: 'GIFTED_PRO' },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: 'No billing history yet. Subscribe to PRO first.', code: 'NO_CUSTOMER' },
      { status: 409 },
    );
  }

  try {
    const session = await stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      return_url: `${getAppUrl(request.url)}${new URL(request.url).searchParams.get('returnTo') === 'settings' ? '/settings' : '/pro'}`,
    });
    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error('[stripe/portal] failed:', stripeErrorSummary(error));
    return NextResponse.json({ error: 'Could not open the billing portal.' }, { status: 502 });
  }
}
