/**
 * app/api/auth/[...nextauth]/route.ts
 * ---------------------------------------------------------------------------
 * NextAuth's catch-all route. Handles `/api/auth/signin`, `/api/auth/callback`,
 * `/api/auth/session`, `/api/auth/csrf`, and friends.
 *
 * Keeping the handler in a route file (rather than instantiating NextAuth in a
 * client component) is what allows `getServerSession()` to work in server
 * components and route handlers elsewhere in the app.
 */

import NextAuth from 'next-auth';

import { authOptions } from '@/lib/auth';

export const runtime = 'nodejs';

const handler = NextAuth(authOptions);

export { handler as GET, handler as POST };
