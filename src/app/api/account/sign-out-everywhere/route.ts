/**
 * app/api/account/sign-out-everywhere/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/account/sign-out-everywhere` - end every session of the signed-in
 * player, this one included, for a lost phone or a shared computer. Other
 * devices notice at their next session check, within five minutes. Their push
 * notifications stop at once.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { forgetAccount } from '@/lib/server/account-check';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { sessionsValidFrom: new Date() } }),
    prisma.webPushSubscription.deleteMany({ where: { userId } }),
  ]);
  forgetAccount(userId);
  return NextResponse.json({ ok: true });
}
