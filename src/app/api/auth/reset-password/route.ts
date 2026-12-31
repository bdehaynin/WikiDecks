/**
 * app/api/auth/reset-password/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auth/reset-password` `{ token, password }` - set a new password
 * from an emailed link.
 *
 * The link proves the player reads that inbox, so the address is marked
 * verified too. Every other unused reset link for the account is voided, and
 * every device is signed out within five minutes (`sessionsValidFrom`).
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { hashPassword, PASSWORD_MAX_LENGTH, validatePasswordStrength } from '@/lib/auth/password';
import { forgetAccount } from '@/lib/server/account-check';
import { consumeAuthToken, isWellFormedToken } from '@/lib/server/auth-tokens';
import { authTokenIpLimiter, loginEmailLimiter } from '@/lib/server/shared-rate-limit';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INVALID_LINK = 'This reset link is invalid or has expired. Ask for a new one.';

export async function POST(request: Request) {
  const decision = await authTokenIpLimiter.attempt(clientIpFromHeaders(request.headers));
  if (!decision.allowed) {
    return NextResponse.json(
      { error: 'Too many attempts. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(decision.retryAfterSeconds) } },
    );
  }

  let body: { token?: unknown; password?: unknown };
  try {
    body = (await readBody(request)) as { token?: unknown; password?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length > PASSWORD_MAX_LENGTH) {
    return NextResponse.json(
      { error: `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`, field: 'password' },
      { status: 400 },
    );
  }
  const strengthError = validatePasswordStrength(password);
  if (strengthError) {
    return NextResponse.json({ error: strengthError, field: 'password' }, { status: 400 });
  }
  if (!isWellFormedToken(body.token)) {
    return NextResponse.json({ error: INVALID_LINK, code: 'INVALID_TOKEN' }, { status: 400 });
  }

  // Hash first: the token is only spent once we know the update can follow.
  const passwordHash = await hashPassword(password);
  const claim = await consumeAuthToken(body.token, 'RESET_PASSWORD');
  if (!claim) {
    return NextResponse.json({ error: INVALID_LINK, code: 'INVALID_TOKEN' }, { status: 400 });
  }

  const now = new Date();
  const user = await prisma.user.findUnique({
    where: { id: claim.userId },
    select: { emailVerifiedAt: true },
  });
  await prisma.$transaction([
    prisma.user.update({
      where: { id: claim.userId },
      data: {
        passwordHash,
        // Signs out every device, including one that is not the player's.
        sessionsValidFrom: now,
        ...(user?.emailVerifiedAt ? {} : { emailVerifiedAt: now }),
      },
    }),
    prisma.authToken.updateMany({
      where: { userId: claim.userId, purpose: 'RESET_PASSWORD', usedAt: null },
      data: { usedAt: now },
    }),
    // A signed-out device stops getting the player's alerts too.
    prisma.webPushSubscription.deleteMany({ where: { userId: claim.userId } }),
  ]);
  forgetAccount(claim.userId);

  // Wrong guesses usually come before a reset: the new password works at once.
  await loginEmailLimiter.clear(`email:${claim.email.toLowerCase()}`);

  return NextResponse.json({ ok: true, email: claim.email });
}
