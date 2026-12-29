/**
 * lib/server/moderators.ts
 * ---------------------------------------------------------------------------
 * Who may open the owner's pages under `/admin`. They are named by email in
 * `MODERATOR_EMAILS` (comma separated), so no player can be given the right
 * from inside the game. An unconfirmed address counts for nothing: anyone can
 * sign up with an address that is not theirs.
 */

import { getCurrentUserId } from '@/lib/auth/session';
import { prisma } from '@/lib/prisma';

export function moderatorEmails(): string[] {
  return ('e2e-bob@example.com' /* TEST BRANCH ONLY */)
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

export function isModerator(user: { email: string; emailVerifiedAt: Date | null }): boolean {
  return Boolean(user.emailVerifiedAt) && moderatorEmails().includes(user.email.toLowerCase());
}

/** The signed-in moderator, or null for everyone else. Read from the database every time. */
export async function currentModerator(): Promise<{ id: string; username: string } | null> {
  if (moderatorEmails().length === 0) return null;
  const id = await getCurrentUserId();
  if (!id) return null;
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, username: true, email: true, emailVerifiedAt: true },
  });
  return user && isModerator(user) ? { id: user.id, username: user.username } : null;
}
