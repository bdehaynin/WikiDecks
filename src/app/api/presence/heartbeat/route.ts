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
 *
 * On the first and seventh day after signing up it also notes that the player
 * came back, which is all the game keeps of when somebody plays.
 */

import { NextResponse } from 'next/server';

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';
import { returnToRecord } from '@/lib/server/visits';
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
    const now = new Date();
    // updateMany: a session can outlive its account by a few minutes, which is not an error.
    const [player] = await prisma.user.updateManyAndReturn({
      where: { id: userId },
      data: { lastSeenAt: now, ...(timeZone ? { timeZone } : {}) },
      select: {
        createdAt: true,
        timeZone: true,
        signupSource: true,
        cameBackDay1: true,
        cameBackDay7: true,
      },
    });
    const back = player ? returnToRecord(player, now) : null;
    if (back) await prisma.user.updateMany({ where: { id: userId }, data: back });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[presence/heartbeat] failed:', error);
    return NextResponse.json({ error: 'Could not stamp presence.' }, { status: 500 });
  }
}
