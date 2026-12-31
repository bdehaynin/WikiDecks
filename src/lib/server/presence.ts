/**
 * lib/server/presence.ts
 * ---------------------------------------------------------------------------
 * Marks the player as online. The bell reads its notices all the while the
 * site is open and in use, so that read carries the mark and no request is
 * made for it alone. The friends list shows a player seen in the last ten
 * minutes as online.
 */

import { prisma } from '@/lib/prisma';
import { TIME_ZONE_HEADER, validTimeZone } from '@/lib/time-zone';

/** The bell asks every 15 to 45 seconds; the row is written far less often. */
const MARK_EVERY_MS = 4 * 60_000;

/** Whom this server marked lately, so most reads do not even ask the database. */
const marked = new Map<string, number>();
const MARKED_KEPT = 10_000;

/** Best effort: a mark that fails must not cost the player what they asked for. */
export async function markSeen(userId: string, request: Request, now = new Date()): Promise<void> {
  const timeZone = validTimeZone(request.headers.get(TIME_ZONE_HEADER));
  const key = `${userId} ${timeZone ?? ''}`;
  if (now.getTime() - (marked.get(key) ?? 0) < MARK_EVERY_MS) return;
  try {
    // updateMany: a session can outlive its account by a few minutes, which is not an error.
    await prisma.user.updateMany({
      where: {
        id: userId,
        OR: [
          { lastSeenAt: null },
          { lastSeenAt: { lt: new Date(now.getTime() - MARK_EVERY_MS) } },
          // The player's clock is kept for reminders in their own evening.
          ...(timeZone ? [{ timeZone: null }, { timeZone: { not: timeZone } }] : []),
        ],
      },
      data: { lastSeenAt: now, ...(timeZone ? { timeZone } : {}) },
    });
    if (marked.size >= MARKED_KEPT) marked.clear();
    marked.set(key, now.getTime());
  } catch (error) {
    console.error('[presence] could not mark the player as seen:', error);
  }
}
