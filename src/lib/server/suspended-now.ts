/**
 * lib/server/suspended-now.ts
 * ---------------------------------------------------------------------------
 * Who is suspended right now, for the session check that runs on every request
 * of every signed-in player. The answer is kept for a few seconds instead of
 * being read each time: there are only ever a handful of suspended accounts.
 */

import { prisma } from '@/lib/prisma';

/** How long an open session may outlive the suspension on another server instance. */
export const SUSPENDED_CACHE_MS = 15_000;

let ids: ReadonlySet<string> = new Set();
let readAt = 0;
let reading: Promise<void> | null = null;

/** The accounts suspended at `now`, as a database filter (`isSuspended` in `lib/moderation.ts`). */
export function suspendedWhere(now: Date) {
  return {
    suspendedAt: { not: null },
    OR: [{ suspendedUntil: null }, { suspendedUntil: { gt: now } }],
  };
}

async function read(): Promise<void> {
  const now = new Date();
  try {
    const rows = await prisma.user.findMany({
      where: suspendedWhere(now),
      select: { id: true },
    });
    ids = new Set(rows.map((row) => row.id));
  } catch (error) {
    // A database hiccup must not sign everybody out: the last answer stands.
    console.error('[suspensions] could not be read:', error);
  }
  readAt = now.getTime();
}

export async function isSuspendedNow(userId: string): Promise<boolean> {
  if (Date.now() - readAt >= SUSPENDED_CACHE_MS) {
    reading ??= read().finally(() => {
      reading = null;
    });
    await reading;
  }
  return ids.has(userId);
}

/** After a suspension or its end, this instance looks again at once. */
export function forgetSuspended(): void {
  readAt = 0;
}
