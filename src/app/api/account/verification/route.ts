/**
 * app/api/account/verification/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/account/verification` - send the signed-in player a fresh
 * "confirm your email" link. Three per 15 minutes per account.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { sendVerificationEmail } from '@/lib/server/account-emails';
import { verificationResendLimiter } from '@/lib/server/shared-rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, username: true, emailVerifiedAt: true },
  });
  if (!user) return NextResponse.json({ error: 'Account no longer exists.' }, { status: 401 });
  if (user.emailVerifiedAt) return NextResponse.json({ ok: true, alreadyVerified: true });

  const decision = await verificationResendLimiter.attempt(`user:${userId}`);
  if (!decision.allowed) {
    return NextResponse.json(
      { error: 'You asked for several emails already. Try again in a few minutes.' },
      { status: 429, headers: { 'Retry-After': String(decision.retryAfterSeconds) } },
    );
  }

  const result = await sendVerificationEmail(user, request.url);
  return NextResponse.json({ ok: true, sent: result.sent });
}
