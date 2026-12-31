/**
 * lib/auth/session.ts
 * ---------------------------------------------------------------------------
 * Server-side helpers for reading the current session.
 *
 * Every protected route handler and server component should go through these
 * rather than calling `getServerSession` directly, so the "how do we identify
 * the caller" question has exactly one answer in the codebase.
 */

import { getServerSession, type Session } from 'next-auth';
import { headers } from 'next/headers';

import { authOptions, type SessionUser } from '@/lib/auth';

/** Sessions being read right now, by the cookies that carry them. */
const reading = new Map<string, Promise<Session | null>>();

/**
 * The caller's session. A grouped request asks up to ten times at once: they
 * share one reading, which is forgotten as soon as it is done.
 */
async function readSession(): Promise<Session | null> {
  const cookies = (await headers()).get('cookie');
  if (!cookies) return getServerSession(authOptions);
  let session = reading.get(cookies);
  if (!session) {
    session = getServerSession(authOptions).finally(() => reading.delete(cookies));
    reading.set(cookies, session);
  }
  return session;
}

/**
 * The signed-in user, or `null`.
 *
 * Note this reads the JWT, which does **not** contain the coin balance. Any
 * code that spends coins must re-read the user row inside a transaction - see
 * `src/app/api/packs/purchase/route.ts`.
 */
export async function getCurrentUser(): Promise<SessionUser | null> {
  try {
    const session = await readSession();
    return session?.user ?? null;
  } catch (error) {
    // A misconfigured NEXTAUTH_SECRET throws here. Returning null keeps public
    // pages rendering instead of turning a config error into a 500 everywhere.
    console.error('[auth] failed to read session:', error);
    return null;
  }
}

/**
 * The signed-in user's id, or `null`.
 *
 * This is the form most call sites want: it is the only value that identifies
 * a row in the database, and it is the one the JWT guarantees is present.
 */
export async function getCurrentUserId(): Promise<string | null> {
  const user = await getCurrentUser();
  return user?.id ?? null;
}
