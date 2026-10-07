/**
 * lib/auth.ts
 * ---------------------------------------------------------------------------
 * NextAuth (Auth.js v4) configuration with a Credentials provider backed by
 * PostgreSQL.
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
 * anything security-sensitive — see the upgrade note in the README.
 *
 * ## What is and is not in the token
 *
 * Only `id`, `username` and `email` are embedded. `passwordHash` is never
 * selected into the payload — a JWT is signed, not encrypted, so anything put
 * in it is readable by the client.
 *
 * The coin balance is deliberately **not** in the token either: it changes
 * whenever a pack is bought, and a stale balance in a cookie would let a
 * client believe it can afford something it cannot. The purchase route re-reads
 * it from the database inside the transaction.
 */

import type { NextAuthOptions } from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';

import { prisma } from '@/lib/prisma';
import { verifyPassword } from '@/lib/auth/password';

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
  // does not match — that origin check is a CSRF defence, so it should not be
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
     * Run on sign-in and on every session read. Keeps the session payload
     * minimal and guarantees `session.user.id` is always present — the
     * purchase route depends on it.
     */
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.username = user.username ?? user.name ?? '';
        token.avatar = user.avatar ?? null;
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
