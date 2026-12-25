/**
 * app/api/presence/heartbeat/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/presence/heartbeat` - stamp the caller's `lastSeenAt`.
 *
 * The friends list reads this as "online" within a 10-minute window. A tiny
 * client beacon fires it on mount and every few minutes; a single indexed
 * row write, no payload, no response body beyond acknowledgement.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  try {
    // updateMany: a session can outlive its account by a few minutes, which is not an error.
    await prisma.user.updateMany({
      where: { id: userId },
      data: { lastSeenAt: new Date() },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[presence/heartbeat] failed:', error);
    return NextResponse.json({ error: 'Could not stamp presence.' }, { status: 500 });
  }
}
