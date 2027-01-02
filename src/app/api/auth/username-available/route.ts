/**
 * app/api/auth/username-available/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/auth/username-available?u=name` - says, while a name is typed, if
 * it can be had: in the sign-up form (nobody signed in yet) and in Settings,
 * where the player's own name counts as free.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { clientIpFromHeaders, SlidingWindowLimiter } from '@/lib/rate-limit';
import { parseUsername, sameUsername, usernameBlocked } from '@/lib/username';

export const dynamic = 'force-dynamic';

/**
 * Names typed by people without an account, per IP. Names are public in the
 * game, so this only keeps a script from leaning on the database, and a count
 * per server is enough. Loose: a class signing up shares one address.
 */
const visitorLimiter = new SlidingWindowLimiter(300, 10 * 60 * 1000);

function answer(state: 'available' | 'taken' | 'invalid' | 'blocked' | 'error', status = 200) {
  return NextResponse.json(
    { available: state === 'available', state },
    { status, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    const { allowed, retryAfterSeconds } = visitorLimiter.attempt(
      clientIpFromHeaders(request.headers),
    );
    if (!allowed) {
      return NextResponse.json(
        { error: 'Too many names checked. Try again in a few minutes.' },
        { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
      );
    }
  }
  const parsed = parseUsername(new URL(request.url).searchParams.get('u'));
  if (!parsed.ok) return answer('invalid');
  if (usernameBlocked(parsed.username, process.env.USERNAME_BLOCKED_WORDS)) {
    return answer('blocked');
  }
  try {
    const other = await prisma.user.findFirst({
      where: {
        ...(userId ? { id: { not: userId } } : {}),
        username: sameUsername(parsed.username),
      },
      select: { id: true },
    });
    return answer(other ? 'taken' : 'available');
  } catch {
    return answer('error', 503);
  }
}
