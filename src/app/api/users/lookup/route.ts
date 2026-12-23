/**
 * app/api/users/lookup/route.ts
 * ---------------------------------------------------------------------------
 * `GET /api/users/lookup?username=...` - resolve a player for PvP challenges.
 *
 * Returns `{ id, username }` or 404. Case-insensitive exact match: usernames
 * are unique, so there is at most one hit and nothing here enumerates the
 * user table. Requires a session - anonymous callers get no player directory.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { sameUsername } from '@/lib/username';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const username = (searchParams.get('username') ?? '').trim();
  if (!username) {
    return NextResponse.json({ error: 'username query parameter is required.' }, { status: 400 });
  }

  try {
    const user = await prisma.user.findFirst({
      where: { username: sameUsername(username) },
      select: { id: true, username: true },
    });
    if (!user) {
      return NextResponse.json({ error: `No player found for "${username}".` }, { status: 404 });
    }
    return NextResponse.json({ ...user, isSelf: user.id === userId });
  } catch (error) {
    console.error('[users/lookup] failed:', error);
    return NextResponse.json({ error: 'Lookup failed.' }, { status: 500 });
  }
}
