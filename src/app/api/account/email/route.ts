/**
 * app/api/account/email/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/account/email { email, password }` - correct an address mistyped
 * at sign-up. Only while it is unconfirmed: nobody has proved that it is
 * theirs, and no lost-password email can reach the player. A confirmed address
 * is what the account is recovered with, so it does not change here. Links
 * sent to the old address stop working (see `lib/server/auth-tokens.ts`).
 */

import { NextResponse } from 'next/server';

import { verifyPassword } from '@/lib/auth/password';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { emailError } from '@/lib/register-input';
import { sendVerificationEmail } from '@/lib/server/account-emails';
import { readBody } from '@/lib/server/read-body';
import { emailChangeLimiter } from '@/lib/server/shared-rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(error: string, status: number, field?: 'email' | 'password') {
  return NextResponse.json({ error, field }, { status });
}

const taken = () => fail('An account with that email already exists.', 409, 'email');

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return fail('You must be signed in.', 401);

  const body = (await readBody(request).catch(() => null)) as Record<string, unknown> | null;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const wrong = emailError(email);
  if (wrong) return fail(wrong, 400, 'email');

  const decision = await emailChangeLimiter.attempt(userId);
  if (!decision.allowed) {
    return NextResponse.json(
      { error: 'Too many tries. Wait an hour and try again.' },
      { status: 429, headers: { 'Retry-After': String(decision.retryAfterSeconds) } },
    );
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        email: true,
        emailVerifiedAt: true,
        passwordHash: true,
      },
    });
    if (!user) return fail('Account no longer exists.', 401);
    if (user.emailVerifiedAt) return fail('Your email is already confirmed.', 409);
    if (!user.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
      return fail('That is not your password.', 403, 'password');
    }
    if (email !== user.email) {
      if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) return taken();
      const { count } = await prisma.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { email },
      });
      if (!count) return fail('Your email is already confirmed.', 409);
    }
    const { sent } = await sendVerificationEmail({ ...user, email }, request.url);
    return NextResponse.json({ ok: true, email, sent });
  } catch (error) {
    // Someone signed up with it in between.
    if ((error as { code?: unknown } | null)?.code === 'P2002') return taken();
    console.error('[account/email] change failed:', error);
    return fail('Could not change your email. Try again.', 500);
  }
}
