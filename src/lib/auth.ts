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
 * A JWT cannot be revoked by itself, so the token is checked against the
 * account every few minutes (`SESSION_RECHECK_MS`): a deleted account, or one
 * whose password was reset since that sign-in, is signed out then. A suspended
 * account is looked for on every request, from a short list kept in memory.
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
import { SIGN_IN_THROTTLED, SIGN_IN_UNAVAILABLE } from '@/lib/auth-entry';
import { verifyPassword } from '@/lib/auth/password';
import { clientIpFromHeaders } from '@/lib/rate-limit';
import { neutralUsernames } from '@/lib/neutral-username';
import { sameUsername } from '@/lib/username';
import { isSuspended, suspensionCode } from '@/lib/moderation';
import { claimGuestPackFromCookies } from '@/lib/server/guest-pack-claim';
import { isSuspendedNow } from '@/lib/server/suspended-now';
import { googleSignupSource } from '@/lib/server/visits';
import { loginEmailLimiter, loginIpLimiter } from '@/lib/server/shared-rate-limit';

/**
 * Best-effort client identity for the sign-in throttle. NextAuth v4 hands
 * `authorize` a Node-style request (plain header object); a `Headers`
 * instance is honoured too. Anything unparseable becomes `'unknown'` -
 * still a usable bucket, just a shared one.
 */
export function ipFromSignInRequest(req: unknown): string {
  try {
    const headers = (req as { headers?: unknown } | null | undefined)?.headers;
    if (!headers) return 'unknown';
    if (typeof (headers as Headers).get === 'function') {
      return clientIpFromHeaders(headers as Headers);
    }
    if (typeof headers === 'object') {
      const record = headers as Record<string, unknown>;
      const forwarded = record['x-forwarded-for'];
      const first = Array.isArray(forwarded)
        ? String(forwarded[0] ?? '').trim()
        : typeof forwarded === 'string'
          ? (forwarded.split(',')[0]?.trim() ?? '')
          : '';
      if (first) return first;
      const real = record['x-real-ip'];
      if (typeof real === 'string' && real.trim()) return real.trim();
    }
  } catch {
    // Unparseable request shape - fall through to the shared bucket.
  }
  return 'unknown';
}

/**
 * Credential-stuffing gate: consumes one attempt from the IP bucket and one
 * from the email bucket, denying when either ceiling is hit. Exported for
 * tests; the sign-in flow calls it before any database work.
 */
export async function loginAttemptAllowed(ip: string, email: string): Promise<boolean> {
  const [byIp, byEmail] = await Promise.all([
    loginIpLimiter.attempt(`ip:${ip}`),
    loginEmailLimiter.attempt(`email:${email}`),
  ]);
  return byIp.allowed && byEmail.allowed;
}

/**
 * Well-formed but wrong-password-equivalent hash: unknown accounts (and
 * OAuth-only rows) burn the same ~100ms of scrypt as a real check, so the
 * response timing cannot distinguish them. Never matches anything.
 */
const DUMMY_HASH = `scrypt$32768$8$1$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`;

/** Google OAuth is offered only when both server credentials are set. */
export const isGoogleAuthConfigured =
  typeof process.env.GOOGLE_CLIENT_ID === 'string' &&
  process.env.GOOGLE_CLIENT_ID.length > 0 &&
  typeof process.env.GOOGLE_CLIENT_SECRET === 'string' &&
  process.env.GOOGLE_CLIENT_SECRET.length > 0;

/**
 * Find-or-create for OAuth sign-ins, keyed by verified email.
 *
 * An existing row (credentials or prior OAuth) is linked by returning it -
 * duplicate emails never throw, they just sign into the same account.
 * Fresh accounts get a neutral name (never the real one Google shares), the Google
 * avatar when present, no local password, and a zero coin starting
 * balance. A taken username moves on to the next candidate, and a lost
 * race on the email signs into the row that won.
 */
export async function ensureOAuthUser(input: {
  email: string;
  avatar?: string | null;
}): Promise<{ id: string; username: string; email: string; avatar: string | null }> {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, username: true, email: true, avatar: true, emailVerifiedAt: true },
  });
  if (existing) {
    // Google only hands over verified addresses: the player owns this inbox.
    // Whoever registered this address with a password never proved they do,
    // so that password and its sessions stop working. Otherwise anyone could
    // register someone's address first and share the account from then on.
    // A failure here refuses the sign-in rather than leaving the door open.
    if (!existing.emailVerifiedAt) {
      const now = new Date();
      await prisma.$transaction([
        prisma.user.update({
          where: { id: existing.id },
          data: { emailVerifiedAt: now, passwordHash: null, sessionsValidFrom: now },
        }),
        // Their phone would keep getting the owner's notifications.
        prisma.webPushSubscription.deleteMany({ where: { userId: existing.id } }),
      ]);
    }
    const { emailVerifiedAt: _verified, ...linked } = existing;
    void _verified;
    return linked;
  }

  const signupSource = await googleSignupSource();
  for (const username of neutralUsernames()) {
    // Usernames are unique regardless of letter case everywhere else
    // (register, settings, lookups), so skip a name that only differs by
    // case instead of creating a look-alike account.
    const taken = await prisma.user.findFirst({
      where: { username: sameUsername(username) },
      select: { id: true },
    });
    if (taken) continue;
    try {
      const created = await prisma.user.create({
        data: {
          email,
          username,
          passwordHash: null,
          avatar: input.avatar ?? null,
          emailVerifiedAt: new Date(),
          // New players start broke: earn wikicoins through play, not signup.
          coins: 0,
          // Fully stocked like credentials signups (mirrors the column default).
          freeBoosters: BOOSTER_CAP,
          signupSource,
        },
        select: { id: true, username: true, email: true, avatar: true },
      });
      // The pack they opened before signing up, if there was one. Never throws.
      await claimGuestPackFromCookies(created.id);
      return created;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // The email appeared concurrently (double click on the Google
      // button): sign into that row instead of failing.
      const winner = await prisma.user.findUnique({
        where: { email },
        select: { id: true, username: true, email: true, avatar: true },
      });
      if (winner) return winner;
      // Someone else took this username between the check and the insert:
      // try the next candidate.
    }
  }

  // Every candidate was taken: fall back to whatever owns the email now, or
  // fail loudly rather than looping forever.
  const fallback = await prisma.user.findUnique({
    where: { email },
    select: { id: true, username: true, email: true, avatar: true },
  });
  if (!fallback) throw new Error('[auth] could not provision OAuth user');
  return fallback;
}

/** True for a Prisma unique-constraint error (P2002). */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if ((error as { code?: unknown }).code === 'P2002') return true;
  return error instanceof Error && error.message.includes('Unique constraint');
}

/** Shape stored in the JWT / exposed through `useSession`. */
export interface SessionUser {
  id: string;
  username: string;
  email: string;
  avatar: string | null;
  /** When this device signed in, in milliseconds. */
  signedInAt?: number;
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
    /** When this sign-in happened, and when it was last checked (epoch ms). */
    signedInAt?: number;
    checkedAt?: number;
  }
}

/** How long a session is trusted before the account is looked at again. */
export const SESSION_RECHECK_MS = 5 * 60 * 1000;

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
    // NextAuth's own error page is a bare grey box without a way back.
    error: '/login',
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
    // TEST BRANCH ONLY (test/e2e-2026-12-15, never merged): passwordless
    // sign-in for e2e_ fixture accounts on this one Preview.
    ...(process.env.VERCEL_ENV === 'preview' &&
    process.env.VERCEL_GIT_COMMIT_REF === 'test/owner-pages-2026-12-29'
      ? [
          CredentialsProvider({
            id: 'e2e',
            name: 'E2E fixture',
            credentials: { username: { label: 'Username', type: 'text' } },
            async authorize(credentials) {
              const username = credentials?.username?.trim() ?? '';
              if (!/^e2e_[a-z0-9]{1,16}$/.test(username)) return null;
              const user =
                (await prisma.user.findUnique({
                  where: { username },
                  select: { id: true, username: true, email: true, avatar: true },
                })) ??
                (await prisma.user.create({
                  data: {
                    email: `${username.replace('_', '-')}@example.com`,
                    username,
                    coins: 0,
                    freeBoosters: 10,
                  },
                  select: { id: true, username: true, email: true, avatar: true },
                }));
              if (await isSuspendedNow(user.id)) return null;
              await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
              return {
                id: user.id,
                email: user.email,
                name: user.username,
                username: user.username,
                avatar: user.avatar,
              };
            },
          }),
        ]
      : []),
    CredentialsProvider({
      name: 'Email and password',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, req) {
        const email = credentials?.email?.trim().toLowerCase();
        const password = credentials?.password;

        if (!email || !password) return null;

        // Throttle before any database work: a denied attempt learns
        // nothing and costs the attacker a bucket slot, not us a query.
        // The form says so: a player who mistyped too often must not think
        // the right password is wrong. Unknown emails are throttled alike,
        // so the answer says nothing about which accounts exist.
        if (!(await loginAttemptAllowed(ipFromSignInRequest(req), email))) {
          console.warn('[auth] throttled sign-in attempt');
          throw new Error(SIGN_IN_THROTTLED);
        }

        // `passwordHash` is selected explicitly so no other column can leak
        // into the session by accident later.
        const user = await prisma.user
          .findUnique({
            where: { email },
            select: {
              id: true,
              username: true,
              email: true,
              avatar: true,
              passwordHash: true,
              suspendedAt: true,
              suspendedUntil: true,
              suspensionReason: true,
            },
          })
          .catch((error: unknown) => {
            // NextAuth sends the text of a thrown error to the browser: say only this.
            console.error('[auth] sign-in could not read the account', error);
            throw new Error(SIGN_IN_UNAVAILABLE);
          });

        // Distinguish "no such user" from "wrong password" in timing but
        // not in response: unknown accounts burn a dummy scrypt first, so
        // both paths cost ~100ms and return the identical null. Emails stay
        // out of the logs - they are PII, not diagnostics.
        if (!user) {
          await verifyPassword(password, DUMMY_HASH);
          console.warn('[auth] sign-in attempt for unknown account');
          return null;
        }

        if (!user.passwordHash) {
          await verifyPassword(password, DUMMY_HASH);
          console.warn('[auth] sign-in attempt for passwordless account');
          return null;
        }

        const valid = await verifyPassword(password, user.passwordHash);
        if (!valid) {
          console.warn('[auth] failed sign-in attempt');
          return null;
        }
        // Only said to whoever has the right password.
        if (isSuspended(user)) throw new Error(suspensionCode(user));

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
    async signIn({ user, account, profile }) {
      if (account?.provider === 'google') {
        const email = user.email?.trim().toLowerCase();
        // The address decides which account opens, so Google itself must vouch for it.
        const vouched = (profile as { email_verified?: unknown } | undefined)?.email_verified;
        if (!email || (vouched !== true && vouched !== 'true')) {
          console.warn('[auth] Google sign-in without a verified email');
          return false;
        }
        try {
          const linked = await ensureOAuthUser({
            email,
            avatar: user.image,
          });
          const suspension = await prisma.user.findUnique({
            where: { id: linked.id },
            select: { suspendedAt: true, suspendedUntil: true, suspensionReason: true },
          });
          // A string sends the player there instead of signing them in.
          if (suspension && isSuspended(suspension))
            return `/login?error=${suspensionCode(suspension)}`;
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
        token.signedInAt = Date.now();
        token.checkedAt = token.signedInAt;
        return token;
      }
      if (typeof token.id !== 'string') return token;
      // Checked on every request, so an open tab stops with the rest.
      if (await isSuspendedNow(token.id)) throw new Error('Session ended: account suspended.');
      const now = Date.now();
      if (trigger !== 'update' && now - (token.checkedAt ?? 0) < SESSION_RECHECK_MS) return token;
      let row;
      try {
        row = await prisma.user.findUnique({
          where: { id: token.id },
          select: { username: true, avatar: true, sessionsValidFrom: true },
        });
      } catch (error) {
        // A database hiccup must not sign everybody out.
        console.error('[auth] session check failed:', error);
        return token;
      }
      // Throwing is how NextAuth v4 ends a session: it clears the cookie.
      if (!row) throw new Error('Session ended: the account no longer exists.');
      if (row.sessionsValidFrom && row.sessionsValidFrom.getTime() > (token.signedInAt ?? 0)) {
        throw new Error('Session ended: the password changed since this sign-in.');
      }
      token.username = row.username;
      token.avatar = row.avatar;
      token.checkedAt = now;
      return token;
    },

    async session({ session, token }) {
      if (token.id) {
        session.user.id = token.id;
        session.user.username = token.username ?? session.user.username ?? '';
        session.user.avatar = token.avatar ?? null;
        session.user.signedInAt = token.signedInAt;
      }
      return session;
    },
  },
};
