/**
 * app/api/signed-out.test.ts
 * ---------------------------------------------------------------------------
 * The middleware leaves `/api/*` alone: each route checks the session itself.
 * This calls every handler of every route without a session. It must answer
 * 401 or 403 before it reaches the database, or be listed in `OPEN` with the
 * reason it may be called by anyone. A new route is covered as soon as its
 * file exists.
 */

import { readdirSync } from 'node:fs';
import path from 'node:path';

import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const database = vi.hoisted(() => ({ calls: [] as string[] }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: async () => null,
  getCurrentUserId: async () => null,
}));
vi.mock('@/lib/prisma', () => {
  const trap = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => trap(`${path}.${String(key)}`),
      apply: () => {
        database.calls.push(path);
        throw new Error(`${path} called without a session`);
      },
    });
  return { prisma: trap('prisma') };
});

/** Handlers that answer without a session, by reason. */
const OPEN = new Set([
  // Signing up, signing in and the links in emails.
  'GET auth/[...nextauth]',
  'POST auth/[...nextauth]',
  'GET auth/username-available',
  'POST auth/register',
  'POST auth/forgot-password',
  'POST auth/reset-password',
  'POST auth/verify-email',
  'GET email/unsubscribe',
  'POST email/unsubscribe',
  // The first pack without an account, the pack shelf and the visit counter.
  'POST packs/guest',
  'GET packs/monthly',
  'GET packs/rotation',
  'GET prices',
  'POST visits',
  // A friend with the link plays a group battle without an account.
  'GET parties/[code]',
  'PATCH parties/[code]',
  // A script error in any visitor's browser, written in the server's log.
  'POST page-errors',
  // The public catalog and market.
  'GET cards/[id]',
  'GET cards/linked',
  'GET cards/random',
  'GET cards/summary',
  'GET catalog',
  'GET catalog/article-extract',
  'GET catalog/index',
  'GET catalog/source-stats',
  'GET collections/sets',
  'GET collections/sets/cards',
  'GET market/average',
  'GET market/history',
  'GET market/stats',
  'GET trending',
  // What every player sees of the others. Private profiles are checked inside.
  'GET auctions',
  'GET battles/recent',
  'GET guilds',
  'GET guilds/[id]',
  'GET guilds/list',
  'GET leaderboard/fame',
  'GET leaderboard/ladder',
  'GET leaderboard/weekly',
  'GET users/inventory',
  'GET users/profile',
  'GET users/search',
  'GET wishlist',
  // Empty for a visitor, so the page frame can ask without an error.
  'GET achievements',
  'GET achievements/summary',
  'GET gifts/pro',
  'GET notifications',
  'GET together',
  // Retired or switched off: nothing happens, signed in or not.
  'GET packs/open',
  'POST packs/free',
  'GET cosmetics',
  'POST cosmetics/buy',
  'POST cosmetics/equip',
  // Hidden from everyone who is not a moderator (404).
  'POST admin/moderation',
  // Signed by Stripe.
  'POST stripe/webhook',
]);

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const files = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
  .map((file) => file.split(path.sep).join('/'))
  .filter((file) => file.endsWith('/route.ts'))
  .sort();

describe('API routes without a session', () => {
  it('refuse before reaching the database, or are open on purpose', async () => {
    vi.stubEnv('CRON_SECRET', 'the-real-one');
    vi.stubGlobal('fetch', () => Promise.reject(new Error('no network in tests')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const wrong: string[] = [];
    const seen = new Set<string>();
    for (const file of files) {
      const route = file.slice(0, -'/route.ts'.length);
      const handlers = (await import(path.join(__dirname, file))) as Record<string, unknown>;
      for (const method of METHODS) {
        const handler = handlers[method];
        if (typeof handler !== 'function') continue;
        const name = `${method} ${route}`;
        seen.add(name);
        if (OPEN.has(name)) continue;
        database.calls.length = 0;
        const request = new NextRequest(`http://localhost:3000/api/${route}`, {
          method,
          ...(method === 'GET' ? {} : { body: '{}' }),
        });
        const params = Promise.resolve({ id: 'x', code: 'x' });
        const { status } = (await handler(request, { params })) as Response;
        if (![401, 403].includes(status) || database.calls.length > 0) {
          wrong.push(`${name} answered ${status} ${database.calls.join(' ')}`.trim());
        }
      }
    }
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    expect(wrong).toEqual([]);
    expect(seen.size).toBeGreaterThan(150);
  }, 60_000);
});
