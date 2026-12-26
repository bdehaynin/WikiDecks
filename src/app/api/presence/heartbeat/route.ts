/**
 * app/api/presence/heartbeat/route.ts
 * ---------------------------------------------------------------------------
 * `POST /api/presence/heartbeat` - stamp the caller's `lastSeenAt`.
 *
 * The friends list reads this as "online" within a 10-minute window. A tiny
 * client beacon fires it on mount and every few minutes; a single indexed
 * row write, no response body beyond acknowledgement. The body may carry the
 * browser's time zone (`{ "timeZone": "Asia/Tokyo" }`), kept for reminders;
 * a missing or unknown one leaves the stored zone as it was.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { validTimeZone } from '@/lib/time-zone';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ error: 'You must be signed in.' }, { status: 401 });
  }

  const body: unknown = await request.json().catch(() => null);
  const timeZone = validTimeZone(
    body && typeof body === 'object' ? (body as { timeZone?: unknown }).timeZone : undefined,
  );

  try {
    // updateMany: a session can outlive its account by a few minutes, which is not an error.
    await prisma.user.updateMany({
      where: { id: userId },
      data: { lastSeenAt: new Date(), ...(timeZone ? { timeZone } : {}) },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[presence/heartbeat] failed:', error);
    return NextResponse.json({ error: 'Could not stamp presence.' }, { status: 500 });
  }
}
