/**
 * lib/server/account-check.ts
 * ---------------------------------------------------------------------------
 * What the session check needs to know about an account, kept for a minute. A
 * sign-in carries the time of its last check in its
 * cookie, but only a page load can write that cookie: without this memory, a
 * player who stays on a page for more than five minutes has the account read
 * again on every request, once for each part of a grouped one.
 */

import { prisma } from '@/lib/prisma';
import { withDeadline } from '@/lib/with-deadline';

/** How long a session is trusted before the account is looked at again. */
export const SESSION_RECHECK_MS = 5 * 60 * 1000;
/** How long one look serves the player's next requests. */
const LOOK_MS = 60_000;
/** When the database does not answer, the sign-in is believed after this long. */
const MAX_WAIT_MS = 5_000;
/** Players remembered at once by one server. */
const KEPT = 5_000;

const select = { username: true, email: true, avatar: true, sessionsValidFrom: true } as const;

function read(userId: string) {
  return prisma.user.findUnique({ where: { id: userId }, select });
}

type Look = { at: number; row: ReturnType<typeof read> };
const looks = new Map<string, Look>();

/** The account, and when it was read: at most `LOOK_MS` ago. Null when the database is silent. */
export async function lookAtAccount(userId: string, { fresh = false } = {}) {
  const now = Date.now();
  let look = looks.get(userId);
  if (fresh || !look || now - look.at >= LOOK_MS) {
    look = { at: now, row: read(userId) };
    looks.delete(userId);
    looks.set(userId, look);
    if (looks.size > KEPT) looks.delete(looks.keys().next().value!);
  }
  try {
    // A change the player just made is worth the whole wait.
    const row = fresh
      ? await look.row
      : await withDeadline<Awaited<typeof look.row> | 'late'>(
          look.row,
          Math.max(0, look.at + MAX_WAIT_MS - Date.now()),
          'late',
        );
    if (row === 'late') return null;
    // An account that is gone is not worth remembering.
    if (!row && looks.get(userId) === look) looks.delete(userId);
    return { row, at: look.at };
  } catch (error) {
    if (looks.get(userId) === look) looks.delete(userId);
    throw error;
  }
}

/** After a change that ends sessions or renames the player, this server looks again at once. */
export function forgetAccount(userId: string): void {
  looks.delete(userId);
}
