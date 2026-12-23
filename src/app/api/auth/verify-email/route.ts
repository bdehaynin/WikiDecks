/**
 * app/api/auth/verify-email/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/auth/verify-email` `{ token }` - confirm an address from the
 * emailed link. /verify-email sends it as soon as the page loads, so the
 * email's button is the only click. POST, not GET, so link scanners that only
 * fetch the URL cannot spend the token; one that runs the page's script and
 * spends it first leaves the player's click still showing "confirmed".
 */

import { NextResponse } from 'next/server';

import { prisma } from '@/lib/prisma';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import {
  consumeAuthToken,
  findSpentVerification,
  isWellFormedToken,
} from '@/lib/server/auth-tokens';
import { authTokenIpLimiter } from '@/lib/server/shared-rate-limit';
import { readBody } from '@/lib/server/read-body';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const INVALID_LINK =
  'This confirmation link is invalid or has expired. You can send a new one from Settings.';

export async function POST(request: Request) {
  const decision = await authTokenIpLimiter.attempt(clientIpFromHeaders(request.headers));
  if (!decision.allowed) {
    return NextResponse.json(
      { error: 'Too many attempts. Try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(decision.retryAfterSeconds) } },
    );
  }

  let body: { token?: unknown };
  try {
    body = (await readBody(request)) as { token?: unknown };
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  if (!isWellFormedToken(body.token)) {
    return NextResponse.json({ error: INVALID_LINK, code: 'INVALID_TOKEN' }, { status: 400 });
  }

  const claim = await consumeAuthToken(body.token, 'VERIFY_EMAIL');
  if (!claim) {
    const spent = await findSpentVerification(body.token);
    if (spent) return NextResponse.json({ ok: true, email: spent.email });
    return NextResponse.json({ error: INVALID_LINK, code: 'INVALID_TOKEN' }, { status: 400 });
  }

  await prisma.user.updateMany({
    where: { id: claim.userId, emailVerifiedAt: null },
    data: { emailVerifiedAt: new Date() },
  });
  return NextResponse.json({ ok: true, email: claim.email });
}
