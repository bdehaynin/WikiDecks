/**
 * src/middleware.ts
 * ---------------------------------------------------------------------------
 * Global access control: the marketing landing page (`/`) is the only page
 * for signed-out visitors; every other page requires a session.
 *
 * - Signed out + public page (`/`, `/first-pack`, `/login`,
 *   `/register`, `/catalog`, `/catalog/sets`) -> through.
 * - Signed out + an address that does not exist -> through, to the 404 page.
 * - Signed out + anything else -> redirect to `/` (the landing + signup).
 * - Signed in + public page -> redirect to `/pack` (authenticated users
 *   never see the marketing/auth pages).
 * - Signed in + app page -> through.
 * - Legal pages, emailed account links and the email unsubscribe page
 *   (`isOpenPage`) -> through for all.
 * - Shared card and season recap pages -> through for all (`/card/*` is
 *   left out of the matcher entirely).
 * - Group battles -> through for all: friends can play one without an account.
 *
 * Session truth comes from `getToken` (the verified NextAuth JWT), not from
 * cookie presence, so a forged or expired cookie cannot pass. `/api/*` is
 * intentionally outside the matcher: API routes enforce auth themselves
 * with `401` JSON (redirecting a `fetch` to an HTML page would break every
 * client), while this middleware guards page navigation.
 */

import { getToken } from 'next-auth/jwt';
import { NextResponse, type NextRequest } from 'next/server';
import { authLandingUrl, inviteLine } from '@/lib/auth-entry';
import { GUEST_PACK_PATH } from '@/lib/guest-pack';

/** Where signed-in visitors land instead of the marketing/auth pages. */
export const SIGNED_IN_ENTRY = '/pack';

/** Pages a signed-out visitor may open. Everything else needs a session. */
/** `/welcome` is `/` for an address with sign-in parameters (`next.config.mjs`). */
export const PUBLIC_PAGES = new Set(['/', '/welcome', GUEST_PACK_PATH, '/login', '/register']);

/**
 * Pages anyone may open, signed in or not: legal pages (linked from every
 * footer and from checkout) and the emailed account links.
 */
export function isOpenPage(pathname: string): boolean {
  return (
    pathname === '/legal' ||
    pathname.startsWith('/legal/') ||
    pathname === '/forgot-password' ||
    pathname === '/reset-password' ||
    pathname === '/verify-email' ||
    pathname === '/unsubscribe' ||
    // The recap playground: sample data only, and a 404 on the production site.
    pathname === '/dev/recap'
  );
}

/** `/card/<id>` and its generated preview image. */
export function isSharedCardPath(pathname: string): boolean {
  return /^\/card\/[A-Za-z0-9]+(\/opengraph-image[^/]*)?$/.test(pathname);
}

/** `/recap/<code>` (a player's shared season recap) and its preview image. */
export function isSharedRecapPath(pathname: string): boolean {
  return /^\/recap\/[A-Za-z0-9]+-\d{4}-[a-f0-9]{16}(\/opengraph-image[^/]*)?$/.test(pathname);
}

/** `/battle/group/<code>`: a friend with the link can play without an account. */
export function isGroupBattlePath(pathname: string): boolean {
  return /^\/battle\/group\/[A-Za-z0-9]+$/.test(pathname);
}

/**
 * First path segment of every section that needs an account. Listed so that
 * an address that exists nowhere shows the 404 page instead of a sign-in form
 * (and so search engines drop dead links). `middleware.test.ts` checks that
 * every folder under `src/app` with a page is accounted for.
 */
export const MEMBER_SECTIONS = new Set([
  'admin',
  'auctions',
  'battle',
  'catalog',
  'collection',
  'dev',
  'friends',
  'guilds',
  'marketplace',
  'messages',
  'notifications',
  'pack',
  'pro',
  'profile',
  'recap',
  'rewards',
  'settings',
  'shop',
  'trades',
]);

function normalise(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.slice(0, -1);
  return pathname;
}

export async function middleware(request: NextRequest) {
  const pathname = normalise(request.nextUrl.pathname);
  if (isOpenPage(pathname)) return NextResponse.next();
  // Look-only branch: pages are empty shells, and every answer is made up (`look-script.ts`).
  if (process.env.VERCEL_ENV !== 'production') return NextResponse.next();
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET });

  if (token !== null) {
    if (PUBLIC_PAGES.has(pathname)) {
      return NextResponse.redirect(new URL(SIGNED_IN_ENTRY, request.url));
    }
    return NextResponse.next();
  }

  // The catalog and its All collections index are a public marketing
  // surface; they are also available while signed in.
  if (PUBLIC_PAGES.has(pathname) || pathname === '/catalog' || pathname === '/catalog/sets') {
    return NextResponse.next();
  }
  // Shared card pages and their preview images must open for anyone with the link.
  if (isSharedCardPath(pathname)) return NextResponse.next();
  // A shared recap link is meant for friends who may not play yet.
  if (isSharedRecapPath(pathname)) return NextResponse.next();
  if (isGroupBattlePath(pathname)) return NextResponse.next();
  if (!MEMBER_SECTIONS.has(pathname.split('/')[1] ?? '')) return NextResponse.next();
  // Keep where they were going: a shared profile, battle or trade link
  // opens the sign-in widget and lands back on that page afterwards.
  const target = `${pathname}${request.nextUrl.search}`;
  const mode = inviteLine(target) ? 'register' : 'login';
  return NextResponse.redirect(new URL(authLandingUrl(mode, target), request.url));
}

/*
 * Everything except API routes (own 401s), public card pages (open to all,
 * so crawlers cost no middleware call), Next internals and files carrying
 * an extension (favicon, manifest, icons, card art, sw.js, sitemaps).
 *
 * A move inside the site (Next.js asks with the `rsc` header) by a browser that holds a
 * sign-in cookie passes too: each call here is a paid server call and a wait. Those pages
 * are the same for everyone and hold nothing private; the API checks every read. The pages
 * where that is not so are named in the last entry and always checked. Next.js reads this
 * object without running the file, so it can only hold plain values.
 */
export const config = {
  matcher: [
    {
      source: '/((?!api|card/|_next/static|_next/image|favicon.ico|.*\\..*).+)',
      missing: [{ type: 'header', key: 'rsc' }],
    },
    {
      source: '/((?!api|card/|_next/static|_next/image|favicon.ico|.*\\..*).+)',
      missing: [
        { type: 'cookie', key: '__Secure-next-auth.session-token' },
        { type: 'cookie', key: 'next-auth.session-token' },
      ],
    },
    // The home page is only checked for a browser that may be signed in: a new visitor gets it
    // straight from Vercel's network, without a server call.
    { source: '/', has: [{ type: 'cookie', key: '__Secure-next-auth.session-token' }] },
    { source: '/', has: [{ type: 'cookie', key: 'next-auth.session-token' }] },
    // Signed-in players are sent away from the first four; the others draw their data on the server.
    '/(welcome|first-pack|login|register|admin|dev)/:path*',
  ],
};
