/**
 * app/api/account/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/account` - the caller's settings profile (identity, tenure,
 * tier). `DELETE /api/account` - erase the account and everything it owns.
 *
 * Deletion is a single `User` row delete: every relation (collection,
 * auctions, bids, trades, friendships, messages, purchases, achievements,
 * guild memberships) cascades at the database level, and guilds the caller
 * leads dissolve with them. Stripe objects are left alone - an active PRO
 * subscription keeps billing until cancelled in the portal, which the
 * settings danger zone links before confirming.
 *
 * Body for DELETE: `{ "confirm": "<username>" }`. The username must match
 * exactly: a misclicked button must never erase an account.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { isProTier } from '@/lib/pro';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in.', 401);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        username: true,
        usernameChangedAt: true,
        email: true,
        createdAt: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
      },
    });
    if (!user) return fail('Account no longer exists.', 401);
    return NextResponse.json({
      username: user.username,
      usernameChangedAt: user.usernameChangedAt?.toISOString() ?? null,
      email: user.email,
      memberSince: user.createdAt.toISOString(),
      tier: user.subscriptionTier,
      isPro: isProTier(user.subscriptionTier, user.subscriptionExpiresAt),
    });
  } catch (error) {
    console.error('[account] read failed:', error);
    return fail('Could not read the account.', 500);
  }
}

export async function DELETE(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to delete your account.', 401);
  }

  let body: { confirm?: unknown };
  try {
    body = (await request.json()) as { confirm?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { username: true, subscriptionTier: true, subscriptionExpiresAt: true },
    });
    if (!user) return fail('Account no longer exists.', 401);

    if (typeof body.confirm !== 'string' || body.confirm !== user.username) {
      return fail('Type your exact username to confirm deletion.', 400, {
        code: 'CONFIRM_MISMATCH',
      });
    }

    if (isProTier(user.subscriptionTier, user.subscriptionExpiresAt)) {
      return fail(
        'Cancel your PRO subscription in the billing portal first - deletion does not stop Stripe billing.',
        409,
        { code: 'ACTIVE_SUBSCRIPTION' },
      );
    }

    await prisma.user.delete({ where: { id: userId } });
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error('[account] delete failed:', error);
    return fail('Could not delete the account.', 500);
  }
}
