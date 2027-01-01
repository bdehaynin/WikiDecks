/**
 * lib/server/purchase-receipts.ts
 * ---------------------------------------------------------------------------
 * Sends the emailed copy of the contract once per real-money Checkout
 * purchase (see `lib/contract-email.ts` for what it says and why).
 *
 * Called by the Stripe webhook after the purchase was granted, including on
 * redeliveries of an already-granted purchase, so a copy that failed to send
 * the first time goes out on Stripe's next retry.
 *
 * ## Exactly one copy
 *
 * - `purchase_receipts.stripeSessionId` is unique: one row per purchase.
 * - `claimedAt` is a short lease. Two deliveries racing on the same session
 *   cannot both send; a lease left by a crashed delivery expires.
 * - `sentAt` is stamped once Resend accepted the message; later deliveries
 *   stop there.
 *
 * When the email cannot be sent, this throws, so the webhook answers 500 and
 * Stripe retries later (for up to three days). The grant itself is idempotent,
 * so those retries cost nothing.
 */

import 'server-only';

import type Stripe from 'stripe';

import { buildContractEmail, type PurchaseKind } from '@/lib/contract-email';
import { prisma } from '@/lib/prisma';
import { sendEmail } from '@/lib/server/email';
import { getAppUrl } from '@/lib/app-url';

/** How long one delivery may hold the right to send before another may retry. */
export const RECEIPT_LEASE_MS = 2 * 60_000;

export class ReceiptNotSentError extends Error {
  constructor(sessionId: string) {
    super(`Contract copy for ${sessionId} could not be sent.`);
    this.name = 'ReceiptNotSentError';
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

export type ReceiptOutcome = 'sent' | 'already_sent' | 'in_progress' | 'no_recipient';

export async function sendPurchaseReceipt({
  session,
  userId,
  kind,
  paidAt,
  requestUrl,
}: {
  session: Stripe.Checkout.Session;
  userId: string;
  kind: PurchaseKind;
  paidAt: Date;
  requestUrl?: string;
}): Promise<ReceiptOutcome> {
  try {
    await prisma.purchaseReceipt.create({
      data: { userId, stripeSessionId: session.id, kind },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // A redelivery: the row exists. The claim below decides what is left to do.
  }

  const now = new Date();
  const claimed = await prisma.purchaseReceipt.updateMany({
    where: {
      stripeSessionId: session.id,
      sentAt: null,
      OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(now.getTime() - RECEIPT_LEASE_MS) } }],
    },
    data: { claimedAt: now },
  });
  if (claimed.count === 0) {
    const row = await prisma.purchaseReceipt.findUnique({
      where: { stripeSessionId: session.id },
      select: { sentAt: true },
    });
    return row?.sentAt ? 'already_sent' : 'in_progress';
  }

  const release = () =>
    prisma.purchaseReceipt.updateMany({
      where: { stripeSessionId: session.id, sentAt: null, claimedAt: now },
      data: { claimedAt: null },
    });

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, username: true },
    });
    if (!user?.email) {
      // The account was deleted after paying: nobody to send to, never retry.
      console.warn('[receipts] no recipient for purchase', session.id);
      await release();
      return 'no_recipient';
    }

    let cosmeticName: string | null = null;
    if (kind === 'cosmetic' && session.metadata?.cosmeticId) {
      const item = await prisma.cosmeticItem.findUnique({
        where: { id: session.metadata.cosmeticId },
        select: { name: true },
      });
      cosmeticName = item?.name ?? null;
    }

    // The amount really credited: only the grant knows whether it was the first purchase.
    const coinPurchase =
      kind === 'coins'
        ? await prisma.coinPurchase.findUnique({
            where: { stripeSessionId: session.id },
            select: { coins: true },
          })
        : null;

    const email = buildContractEmail({
      kind,
      coinsCredited: coinPurchase?.coins ?? null,
      username: user.username,
      orderReference: session.id,
      metadata: (session.metadata ?? {}) as Record<string, string>,
      cosmeticName,
      amountTotal: session.amount_total ?? 0,
      amountTax: session.total_details?.amount_tax ?? 0,
      currency: session.currency ?? 'usd',
      paidAt,
      appUrl: getAppUrl(requestUrl),
    });

    const result = await sendEmail({ to: user.email, ...email });
    if (!result.sent) throw new ReceiptNotSentError(session.id);

    await prisma.purchaseReceipt.updateMany({
      where: { stripeSessionId: session.id, claimedAt: now },
      data: { sentAt: new Date() },
    });
    return 'sent';
  } catch (error) {
    await release().catch(() => undefined);
    throw error;
  }
}
