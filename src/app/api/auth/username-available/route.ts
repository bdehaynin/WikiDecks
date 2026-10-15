import { NextResponse } from 'next/server';
import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { parseUsername, usernameBlocked } from '@/lib/username';

export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId)
    return NextResponse.json(
      { error: 'Your session has expired. Sign in again.' },
      { status: 401 },
    );
  const parsed = parseUsername(new URL(request.url).searchParams.get('u'));
  if (!parsed.ok) return NextResponse.json({ available: false, state: 'invalid' });
  if (usernameBlocked(parsed.username, process.env.USERNAME_BLOCKED_WORDS))
    return NextResponse.json({ available: false, state: 'blocked' });
  try {
    const other = await prisma.user.findFirst({
      where: { id: { not: userId }, username: { equals: parsed.username, mode: 'insensitive' } },
      select: { id: true },
    });
    return NextResponse.json(
      { available: !other, state: other ? 'taken' : 'available' },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch {
    return NextResponse.json({ available: false, state: 'error' }, { status: 503 });
  }
}
