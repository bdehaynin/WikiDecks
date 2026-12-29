/**
 * lib/server/pro-gifts.ts
 * ---------------------------------------------------------------------------
 * Database side of gifted PRO: who may receive one, granting a paid gift from
 * the Stripe webhook, taking it back after a refund or dispute, and the
 * recipient's surprise reveal.
 *
 * The rules (prices, date maths, how a gift merges with a subscription) live
 * in `lib/pro-gifts.ts`; this file only reads and writes rows.
 */

import 'server-only';

import { isSuspended } from '@/lib/moderation';
import { prisma } from '@/lib/prisma';
import {
  applyGift,
  cleanGiftNote,
  getProGiftOption,
  hasPaidPro,
  revokeGift,
} from '@/lib/pro-gifts';
import { areFriends } from './social';

export type GiftRecipientCheck =
  | { ok: true; recipient: { id: string; username: string } }
  | { ok: false; status: 400 | 403 | 404 | 409; message: string };

/** May `senderId` buy a PRO gift for `recipientId` right now? */
export async function checkGiftRecipient(
  senderId: string,
  recipientId: unknown,
): Promise<GiftRecipientCheck> {
  if (typeof recipientId !== 'string' || recipientId.length === 0 || recipientId.length > 64) {
    return { ok: false, status: 400, message: 'Choose a friend to gift PRO to.' };
  }
  if (recipientId === senderId) {
    return {
      ok: false,
      status: 400,
      message: 'PRO gifts are for friends. Subscribe to get PRO yourself.',
    };
  }
  const recipient = await prisma.user.findUnique({
    where: { id: recipientId },
    select: {
      id: true,
      username: true,
      isBot: true,
      isHouse: true,
      subscriptionTier: true,
      subscriptionExpiresAt: true,
      giftedProUntil: true,
      suspendedAt: true,
      suspendedUntil: true,
    },
  });
  if (!recipient || recipient.isBot || recipient.isHouse) {
    return { ok: false, status: 404, message: 'That player could not be found.' };
  }
  if (!(await areFriends(senderId, recipientId))) {
    return {
      ok: false,
      status: 403,
      message: 'You can only gift PRO to players on your friends list.',
    };
  }
  if (isSuspended(recipient)) {
    return { ok: false, status: 409, message: `${recipient.username} is not available right now.` };
  }
  if (hasPaidPro(recipient)) {
    return {
      ok: false,
      status: 409,
      message: `${recipient.username} already has a PRO subscription.`,
    };
  }
  return { ok: true, recipient: { id: recipient.id, username: recipient.username } };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

export interface GiftSessionLike {
  id: string;
  amount_total?: number | null;
  currency?: string | null;
  metadata?: Record<string, string> | null;
}

/**
 * Grant a paid gift from `checkout.session.completed`. Idempotent: the
 * unique session id makes a redelivery a no-op. Months come from the price
 * table, so a forged metadata value can only name an option that exists.
 */
export async function grantProGift(
  session: GiftSessionLike,
  now: Date = new Date(),
): Promise<'granted' | 'duplicate' | 'invalid'> {
  const metadata = session.metadata ?? {};
  const senderId = metadata.userId;
  const recipientId = metadata.recipientId;
  const option = getProGiftOption(Number.parseInt(metadata.months ?? '', 10));
  if (!senderId || !recipientId || !option || senderId === recipientId) return 'invalid';

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.proGift.findUnique({
        where: { stripeSessionId: session.id },
        select: { id: true },
      });
      if (existing) return 'duplicate' as const;
      // Lock the recipient so two gifts (or a gift and a subscription event)
      // stack on each other instead of both reading the same end date.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${recipientId} FOR UPDATE`;
      const recipient = await tx.user.findUnique({
        where: { id: recipientId },
        select: { subscriptionTier: true, subscriptionExpiresAt: true, giftedProUntil: true },
      });
      if (!recipient) throw new Error('Gift recipient no longer exists.');
      const grant = applyGift(recipient, option.months, now);
      await tx.proGift.create({
        data: {
          stripeSessionId: session.id,
          senderId,
          recipientId,
          months: option.months,
          startsAt: grant.startsAt,
          endsAt: grant.endsAt,
          amountCents: session.amount_total ?? 0,
          currency: (session.currency ?? 'usd').toLowerCase(),
          note: cleanGiftNote(metadata.note),
        },
      });
      await tx.user.update({ where: { id: recipientId }, data: grant.data });
      return 'granted' as const;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return 'duplicate';
    throw error;
  }
}

/**
 * Take a gift back after a full refund or any dispute. Partial refunds keep
 * the gift. Returns the recipient id when something was taken back.
 */
export async function reverseProGift(sessionId: string): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const gift = await tx.proGift.findUnique({ where: { stripeSessionId: sessionId } });
    if (!gift) return null;
    // Stripe announces one dispute twice, sometimes at once: only the first may take time off.
    const claimed = await tx.proGift.updateMany({
      where: { id: gift.id, reversedAt: null },
      data: { reversedAt: new Date() },
    });
    if (claimed.count === 0) return null;
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${gift.recipientId} FOR UPDATE`;
    const recipient = await tx.user.findUnique({
      where: { id: gift.recipientId },
      select: { subscriptionTier: true, subscriptionExpiresAt: true, giftedProUntil: true },
    });
    if (!recipient) return null;
    await tx.user.update({ where: { id: gift.recipientId }, data: revokeGift(recipient, gift) });
    return gift.recipientId;
  });
}

export interface PendingGiftReveal {
  id: string;
  months: number;
  fromUsername: string;
  note: string | null;
  endsAt: string;
}

/** Gifts the player has not opened yet, oldest first. */
export async function pendingGiftReveals(userId: string): Promise<PendingGiftReveal[]> {
  const gifts = await prisma.proGift.findMany({
    where: { recipientId: userId, revealedAt: null, reversedAt: null },
    select: {
      id: true,
      months: true,
      note: true,
      endsAt: true,
      sender: { select: { username: true } },
    },
    orderBy: { createdAt: 'asc' },
    take: 10,
  });
  return gifts.map((gift) => ({
    id: gift.id,
    months: gift.months,
    fromUsername: gift.sender.username,
    note: gift.note,
    endsAt: gift.endsAt.toISOString(),
  }));
}

/** Mark the player's own gifts as revealed. Ids of other players' gifts do nothing. */
export async function markGiftsRevealed(userId: string, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const result = await prisma.proGift.updateMany({
    where: { id: { in: ids.slice(0, 20) }, recipientId: userId, revealedAt: null },
    data: { revealedAt: new Date() },
  });
  return result.count;
}
