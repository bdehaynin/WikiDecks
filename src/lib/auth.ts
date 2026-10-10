/**
 * lib/auth.ts
 * ---------------------------------------------------------------------------
 * NextAuth (Auth.js v4) configuration with a Credentials provider backed by
 * PostgreSQL, plus opt-in Google OAuth (linked by verified email, so one
 * address is always one account).
 *
 * ## Why JWT sessions rather than database sessions
 *
 * `session.strategy = 'jwt'` keeps the session in a signed cookie instead of
 * issuing a DB query on every request. That matters here because the hot paths
 * (`/api/packs/purchase`, the collection grid) need the current user *and*
 * their live coin balance; with a database session strategy every one of those
 * would add a round-trip purely to identify the caller.
 *
 * The trade-off is that a JWT cannot be revoked server-side without a denylist.
 * That is acceptable for a game session and would not be acceptable for
 * anything security-sensitive - see the upgrade note in the README.
 *
 * ## What is and is not in the token
 *
 * Only `id`, `username` and `email` are embedded. `passwordHash` is never
 * selected into the payload - a JWT is signed, not encrypted, so anything put
 * in it is readable by the client.
 *
 * The coin balance is deliberately **not** in the token either: it changes
 * whenever a pack is bought, and a stale balance in a cookie would let a
 * client believe it can afford something it cannot. The purchase route re-reads
 * it from the database inside the transaction.
 */

import type { NextAuthOptions } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import GoogleProvider from 'next-auth/providers/google';

import { prisma } from '@/lib/prisma';
import { BOOSTER_CAP } from '@/lib/boosters';
import { verifyPassword } from '@/lib/auth/password';

/** Google OAuth is offered only when both server credentials are set. */
export const isGoogleAuthConfigured =
  typeof process.env.GOOGLE_CLIENT_ID === 'string' &&
  process.env.GOOGLE_CLIENT_ID.length > 0 &&
  typeof process.env.GOOGLE_CLIENT_SECRET === 'string' &&
  process.env.GOOGLE_CLIENT_SECRET.length > 0;

/**
 * Derive a valid username from an OAuth profile (no database involved).
 *
 * Strips everything outside `[a-zA-Z0-9_-]`, falls back to the email local
 * part and finally to `"trainer"`, then truncates to 24 chars. Uniqueness
 * is handled by the caller (`ensureOAuthUser` appends a numeric suffix),
 * so this stays pure and unit-testable.
 */
export function sanitizeOAuthUsername(name: string | null | undefined, email: string): string {
  const localPart = email.split('@')[0] ?? '';
  const raw = (name ?? '').trim() || localPart;
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  if (cleaned.length >= 3) return cleaned;
  const fromEmail = localPart.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  if (fromEmail.length >= 3) return fromEmail;
  return 'trainer';
}

/**
 * Find-or-create for OAuth sign-ins, keyed by verified email.
 *
 * An existing row (credentials or prior OAuth) is linked by returning it -
 * duplicate emails never throw, they just sign into the same account.
 * Fresh accounts get a unique username (`base`, `base-2`, …), the Google
 * avatar when present, no local password, and the standard 1,000-coin
 * starting balance. A lost uniqueness race re-reads instead of failing.
 */
export async function ensureOAuthUser(input: {
  email: string;
  name?: string | null;
  avatar?: string | null;
}): Promise<{ id: string; username: string; email: string; avatar: string | null }> {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, username: true, email: true, avatar: true },
  });
  if (existing) return existing;

  const base = sanitizeOAuthUsername(input.name, email);
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const username = attempt === 0 ? base : `${base.slice(0, 22)}-${attempt + 1}`;
    try {
      return await prisma.user.create({
        data: {
          email,
          username,
          passwordHash: null,
          avatar: input.avatar ?? null,
          coins: 1000,
          // Fully stocked like credentials signups (mirrors the column default).
          freeBoosters: BOOSTER_CAP,
        },
        select: { id: true, username: true, email: true, avatar: true },
      });
    } catch (error) {
      // Lost a username race (or the email appeared concurrently): re-read
      // and return whoever owns it now instead of throwing.
      if (error instanceof Error && error.message.includes('Unique constraint')) {
        const winner = await prisma.user.findUnique({
          where: { email },
          select: { id: true, username: true, email: true, avatar: true },
        });
        if (winner) return winner;
      }
      throw error;
    }
  }

  // Practically unreachable (25 distinct usernames collided): fall back to
  // whatever owns the email now, or fail loudly rather than looping forever.
  const fallback = await prisma.user.findUnique({
    where: { email },
    select: { id: true, username: true, email: true, avatar: true },
  });
  if (!fallback) throw new Error('[auth] could not provision OAuth user');
  return fallback;
}

/** Shape stored in the JWT / exposed through `useSession`. */
export interface SessionUser {
  id: string;
  username: string;
  email: string;
  avatar: string | null;
}

declare module 'next-auth' {
  interface Session {
    user: SessionUser;
  }

  interface User {
    username?: string;
    avatar?: string | null;
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    id?: string;
    username?: string;
    avatar?: string | null;
  }
}

export const authOptions: NextAuthOptions = {
  // NextAuth v4 derives the expected origin from this. It is required (not
  // optional) for the Credentials flow, because `signIn()` from the browser
  // posts to `/api/auth/callback` and NextAuth rejects a request whose Origin
  // does not match - that origin check is a CSRF defence, so it should not be
  // worked around.
  //
  // (In Auth.js v5 this is replaced by `trustHost: true`; v4 has no such
  // option and relies on NEXTAUTH_URL instead.)
  secret: process.env.NEXTAUTH_SECRET,

  session: {
    strategy: 'jwt',
    // 30 days. Long enough to avoid re-prompting on every visit; see the
    // revocation note above.
    maxAge: 30 * 24 * 60 * 60,
  },

  pages: {
    signIn: '/login',
  },

  providers: [
    // Google OAuth is opt-in per deployment: without client credentials the
    // provider is omitted (rather than misconfigured) and the UI hides its
    // button by reading `/api/auth/providers`.
    ...(isGoogleAuthConfigured
      ? [
          GoogleProvider({
            clientId: process.env.GOOGLE_CLIENT_ID as string,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
          }),
        ]
      : []),
    CredentialsProvider({
      name: 'Email and password',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        const email = credentials?.email?.trim().toLowerCase();
        const password = credentials?.password;

        if (!email || !password) return null;

        // `passwordHash` is selected explicitly so no other column can leak
        // into the session by accident later.
        const user = await prisma.user.findUnique({
          where: { email },
          select: { id: true, username: true, email: true, avatar: true, passwordHash: true },
        });

        // Distinguish "no such user" from "wrong password" in the *logs* only.
        // The HTTP response is identical for both so the endpoint cannot be used
        // to enumerate registered email addresses.
        if (!user) {
          console.warn(`[auth] sign-in attempt for unknown account: ${email}`);
          return null;
        }

        if (!user.passwordHash) {
          console.warn(`[auth] account ${email} has no local password (OAuth-only?)`);
          return null;
        }

        const valid = await verifyPassword(password, user.passwordHash);
        if (!valid) {
          console.warn(`[auth] failed sign-in for ${email}`);
          return null;
        }

        return {
          id: user.id,
          email: user.email,
          name: user.username,
          username: user.username,
          avatar: user.avatar,
        };
      },
    }),
  ],

  callbacks: {
    /**
     * Link OAuth accounts to rows: a verified Google email either finds its
     * user (credentials or prior OAuth - same account, no duplicates) or
     * provisions one. Returning `true` continues the sign-in; `false` would
     * bounce to the error page, so failures here deny access safely.
     */
    async signIn({ user, account }) {
      if (account?.provider === 'google') {
        const email = user.email?.trim().toLowerCase();
        if (!email) {
          console.warn('[auth] Google sign-in without a verified email');
          return false;
        }
        try {
          const linked = await ensureOAuthUser({
            email,
            name: user.name,
            avatar: user.image,
          });
          user.id = linked.id;
          user.username = linked.username;
          user.avatar = linked.avatar;
          return true;
        } catch (error) {
          console.error('[auth] Google account linking failed:', error);
          return false;
        }
      }
      return true;
    },

    /**
     * Run on sign-in and on every session read. Keeps the session payload
     * minimal and guarantees `session.user.id` is always present - the
     * purchase route depends on it.
     *
     * `trigger === 'update'` fires after `useSession().update()` (used by
     * the settings username editor): the row is re-read so the token
     * carries the stored name - a client can never crown itself with
     * someone else's username, because the database is the authority.
     */
    async jwt({ token, user, trigger }) {
      if (user) {
        token.id = user.id;
        token.username = user.username ?? user.name ?? '';
        token.avatar = user.avatar ?? null;
        return token;
      }
      if (trigger === 'update' && typeof token.id === 'string') {
        const row = await prisma.user.findUnique({
          where: { id: token.id },
          select: { username: true, avatar: true },
        });
        if (row) {
          token.username = row.username;
          token.avatar = row.avatar;
        }
      }
      return token;
    },

    async session({ session, token }) {
      if (token.id) {
        session.user.id = token.id;
        session.user.username = token.username ?? session.user.username ?? '';
        session.user.avatar = token.avatar ?? null;
      }
      return session;
    },
  },
};
