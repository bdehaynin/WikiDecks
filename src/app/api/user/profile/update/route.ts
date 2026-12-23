/**
 * app/api/user/profile/update/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/user/profile/update` - rename the caller's account.
 *
 * Body: `{ "username": "…" }`. Trimmed, 3-20 chars, `[a-zA-Z0-9_-]`
 * (shape checked in `lib/username.ts`); the name must be unused
 * case-insensitively by anyone else (409 otherwise - usernames identify
 * duel rivals and mention targets, so near-collisions are refused too).
 * OAuth users rename exactly like credentials users: creation method is
 * not identity. The session JWT refreshes through `update()` (see the
 * `jwt` callback in `lib/auth.ts`, which re-reads the row).
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { formatDate } from '@/lib/format';
import { prisma } from '@/lib/prisma';
import {
  parseUsername,
  usernameBlocked,
  nextUsernameChangeAt,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  sameUsername,
} from '@/lib/username';
import { readBody } from '@/lib/server/read-body';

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
    body = (await readBody(request)) as { username?: unknown };
  } catch {
    return fail('Request body must be valid JSON.', 400);
  }

  const parsed = parseUsername(body.username);
  if (typeof body.username === 'string' && body.username.includes('@'))
    return fail('The @ symbol is not allowed in a username.', 400);
  if (!parsed.ok) {
    switch (parsed.reason) {
      case 'EMPTY':
        return fail('A new username is required.', 400);
      case 'BAD_LENGTH':
        return fail(
          `Usernames must be ${USERNAME_MIN_LENGTH}-${USERNAME_MAX_LENGTH} characters.`,
          400,
        );
      case 'BAD_CHARS':
        return fail('Usernames may only use letters, digits, _ and -.', 400);
    }
  }
  if (usernameBlocked(parsed.username, process.env.USERNAME_BLOCKED_WORDS))
    return fail('This username contains a word that is not allowed.', 400, {
      code: 'USERNAME_BLOCKED',
    });

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId} FOR UPDATE`;
      const current = await tx.user.findUnique({
        where: { id: userId },
        select: { username: true, usernameChangedAt: true },
      });
      if (!current) return fail('Your session has expired. Sign in again.', 401);
      if (current.username === parsed.username)
        return NextResponse.json({ username: current.username });
      const nextAt = nextUsernameChangeAt(current.usernameChangedAt);
      if (nextAt && nextAt.getTime() > Date.now())
        return fail(
          `You can change your username once a week. Next change: ${formatDate(nextAt)}.`,
          409,
          { code: 'USERNAME_CHANGE_COOLDOWN', nextAllowedAt: nextAt.toISOString() },
        );
      const clash = await tx.user.findFirst({
        where: {
          id: { not: userId },
          username: sameUsername(parsed.username),
        },
        select: { id: true },
      });
      if (clash) return fail('That username is taken.', 409, { code: 'USERNAME_TAKEN' });

      const user = await tx.user.update({
        where: { id: userId },
        data: { username: parsed.username, usernameChangedAt: new Date() },
        select: { username: true },
      });
      return NextResponse.json({ username: user.username });
    });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002')
      return fail('That username is taken.', 409, { code: 'USERNAME_TAKEN' });
    console.error('[user/profile/update] failed:', error);
    return fail('Could not save your username.', 500);
  }
}
