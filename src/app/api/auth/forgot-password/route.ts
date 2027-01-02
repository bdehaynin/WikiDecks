/**
 * app/api/auth/forgot-password/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auth/forgot-password` `{ email }` - email a reset link.
 *
 * Always answers `200 { ok: true }` for a well-formed request, whether or not
 * the address has an account, so the form cannot be used to find out who
 * plays. Rate-limited per IP and per address.
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { sendPasswordResetEmail } from '@/lib/server/account-emails';
import { afterResponse } from '@/lib/server/after-response';
import { passwordResetEmailLimiter, passwordResetIpLimiter } from '@/lib/server/shared-rate-limit';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(request: Request) {
  const ipDecision = await passwordResetIpLimiter.attempt(clientIpFromHeaders(request.headers));
  if (!ipDecision.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(ipDecision.retryAfterSeconds) } },
    );
  }

  let body: { email?: unknown };
  try {
    body = (await readBody(request)) as { email?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(email) || email.length > 320) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }

  // Per-address limit answers like success: a 429 here would confirm the
  // address exists to whoever is hammering it.
  const emailDecision = await passwordResetEmailLimiter.attempt(`email:${email}`);
  if (emailDecision.allowed) {
    try {
      const user = await prisma.user.findUnique({
        where: { email },
        select: { id: true, email: true, username: true },
      });
      // After the answer: waiting for the email would tell an address with an account apart.
      if (user) {
        await afterResponse('auth/forgot-password', () =>
          sendPasswordResetEmail(user, request.url),
        );
      }
    } catch (error) {
      console.error(
        '[auth/forgot-password] failed:',
        error instanceof Error ? error.message : error,
      );
    }
  }

  return NextResponse.json({ ok: true });
}
