/**
 * app/api/packs/guest/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/packs/guest` - open the one free pack a visitor gets without an
 * account.
 *
 * Asking again from the same browser returns the same five cards. The cards
 * belong to nobody until an account is created there (see
 * `lib/server/guest-pack-claim.ts`), so nothing here moves money or stock.
 * A per-address limit stands in for the security check, which would come
 * before the visitor has seen a single card.
 *
 * Body, optional: `{ "source": "link:name" }`, kept with the pack so the account
 * that takes the cards still counts for the link that brought it.
 */

import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { GUEST_PACK_COOKIE, GUEST_PACK_MAX_AGE_SECONDS } from '@/lib/guest-pack';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { openGuestPack, readGuestPack } from '@/lib/server/guest-packs';
import { readBody } from '@/lib/server/read-body';
import { timedRoute } from '@/lib/server/request-timing';
import { guestPackLimiter } from '@/lib/server/shared-rate-limit';
import { validSource } from '@/lib/visit-source';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, code: string, headers?: HeadersInit) {
  return NextResponse.json({ error: message, code }, { status, headers });
}

export const POST = timedRoute('pack.guest', async (request, timer) => {
  if (await getCurrentUserId()) {
    return fail('You already have an account. Your packs are waiting.', 409, 'SIGNED_IN');
  }

  const jar = await cookies();
  const held = await readGuestPack(jar.get(GUEST_PACK_COOKIE)?.value);
  if (held.kind === 'waiting') return NextResponse.json({ opening: held.opening });
  if (held.kind === 'claimed') {
    return fail('You already opened your free pack. Sign in to open more.', 409, 'CLAIMED');
  }

  const limit = await guestPackLimiter.attempt(clientIpFromHeaders(request.headers));
  if (!limit.allowed) {
    return fail(
      'Many packs were just opened from your network. Create an account to open yours now.',
      429,
      'RATE_LIMITED',
      { 'Retry-After': String(limit.retryAfterSeconds) },
    );
  }
  timer.mark('guard');

  const body = (await readBody(request).catch(() => null)) as { source?: unknown } | null;
  const opened = await openGuestPack(validSource(body?.source));
  if (!opened) return fail('No cards are available right now. Try again soon.', 503, 'NO_CARDS');
  timer.mark('draw');

  const response = NextResponse.json({ opening: opened.opening }, { status: 201 });
  response.cookies.set(GUEST_PACK_COOKIE, opened.token, {
    httpOnly: true,
    // Lax, not Strict: the browser must still send it on the way back from Google.
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: GUEST_PACK_MAX_AGE_SECONDS,
  });
  return response;
});
