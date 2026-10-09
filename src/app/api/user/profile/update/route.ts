/**
 * app/api/user/profile/update/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/user/profile/update` — rename the caller's account.
 *
 * Body: `{ "username": "…" }`. Trimmed, 3–20 chars, `[a-zA-Z0-9_-]`
 * (shape checked in `lib/username.ts`); the name must be unused
 * case-insensitively by anyone else (409 otherwise — usernames identify
 * duel rivals and mention targets, so near-collisions are refused too).
 * OAuth users rename exactly like credentials users: creation method is
 * not identity. The session JWT refreshes through `update()` (see the
 * `jwt` callback in `lib/auth.ts`, which re-reads the row).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { parseUsername, USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from '@/lib/username';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return fail('You must be signed in to change your username.', 401);
  }

  let body: { username?: unknown };
  try {
    body = (await request.json()) as { username?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = parseUsername(body.username);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'EMPTY':
        return fail('A new username is required.', 400);
      case 'BAD_LENGTH':
        return fail(
          `Usernames must be ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} characters.`,
          400,
        );
      case 'BAD_CHARS':
        return fail('Usernames may only use letters, digits, _ and -.', 400);
    }
  }

  try {
    const clash = await prisma.user.findFirst({
      where: {
        id: { not: userId },
        username: { equals: parsed.username, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (clash) return fail('That username is taken.', 409, { code: 'USERNAME_TAKEN' });

    const user = await prisma.user.update({
      where: { id: userId },
      data: { username: parsed.username },
      select: { username: true },
    });
    return NextResponse.json({ username: user.username });
  } catch (error) {
    console.error('[user/profile/update] failed:', error);
    return fail('Could not save your username.', 500);
  }
}
