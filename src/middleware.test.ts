// @vitest-environment node
/**
 * middleware.test.ts
 * ---------------------------------------------------------------------------
 * Access-control contract: signed-out visitors only reach the landing and
 * auth pages (everything else bounces to the landing sign-in, keeping
 * the target as callbackUrl); signed-in visitors never
 * see the landing/auth pages (they go to `/pack`).
 */

import { getToken } from 'next-auth/jwt';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isSharedCardPath, isSharedRecapPath, middleware } from './middleware';

vi.mock('next-auth/jwt', () => ({ getToken: vi.fn() }));

const mockedGetToken = vi.mocked(getToken);

function request(path: string): NextRequest {
  return new NextRequest(new URL(path, 'http://localhost'));
}

function locationOf(response: Response): string {
  return response.headers.get('location') ?? '';
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('middleware, signed out', () => {
  beforeEach(() => {
    mockedGetToken.mockResolvedValue(null);
  });

  it.each([
    '/collection',
    '/marketplace',
    '/duels',
    '/auctions',
    '/guilds',
    '/pack',
    '/settings',
    '/trades',
    '/messages',
    '/friends',
    '/profile',
    '/leaderboard',
    '/achievements',
    '/pro',
    '/shop',
  ])('redirects %s to the landing sign-in, keeping the target', async (path) => {
    const response = await middleware(request(path));
    expect(response.status).toBe(307);
    const location = new URL(locationOf(response));
    expect(location.pathname).toBe('/');
    expect(location.searchParams.get('auth')).toBe('login');
    expect(location.searchParams.get('callbackUrl')).toBe(path);
  });

  it('keeps the query string of a shared link', async () => {
    const response = await middleware(request('/profile/alice?tab=decks'));
    const location = new URL(locationOf(response));
    expect(location.searchParams.get('callbackUrl')).toBe('/profile/alice?tab=decks');
  });

  it.each([
    '/',
    '/login',
    '/register',
    '/catalog',
    '/catalog/',
    '/catalog/sets',
    '/catalog/sets/',
    '/card/clx0abc123def456ghi789jk',
    '/card/clx0abc123def456ghi789jk/opengraph-image',
    '/recap/clx0abc123def456ghi789jk-2026-0123456789abcdef',
    '/recap/clx0abc123def456ghi789jk-2026-0123456789abcdef/opengraph-image',
    '/legal/terms',
    '/legal/privacy',
    '/legal/notice',
    '/forgot-password',
    '/reset-password',
    '/verify-email',
  ])('lets signed-out visitors open %s', async (path) => {
    const response = await middleware(request(path));
    expect(locationOf(response)).toBe('');
  });
});

describe('shared card paths', () => {
  it.each(['/card', '/card/', '/card/a/b', '/card/../collection', '/cards/x'])(
    'keeps %s behind sign-in',
    (path) => {
      expect(isSharedCardPath(path)).toBe(false);
    },
  );
});

describe('shared recap paths', () => {
  it.each([
    '/recap',
    '/recap/',
    '/recap/clx0abc123def456ghi789jk',
    '/recap/clx0abc123def456ghi789jk-2026',
    '/recap/clx0abc123def456ghi789jk-2026-0123456789abcdef/extra',
    '/recap/../collection',
  ])('keeps %s behind sign-in', (path) => {
    expect(isSharedRecapPath(path)).toBe(false);
  });
});

describe('middleware, signed in', () => {
  beforeEach(() => {
    mockedGetToken.mockResolvedValue({ id: 'user-1' } as never);
  });

  it.each(['/', '/login', '/register'])('sends %s to the pack stage', async (path) => {
    const response = await middleware(request(path));
    expect(response.status).toBe(307);
    expect(locationOf(response)).toBe('http://localhost/pack');
  });

  it.each(['/collection', '/pack', '/duels', '/settings'])(
    'lets signed-in players open %s',
    async (path) => {
      const response = await middleware(request(path));
      expect(locationOf(response)).toBe('');
    },
  );
});

describe('open pages', () => {
  it.each([
    '/legal/terms',
    '/legal/privacy',
    '/legal/notice',
    '/reset-password',
    '/verify-email',
    '/unsubscribe',
  ])('lets signed-in players open %s without bouncing to the app', async (path) => {
    mockedGetToken.mockResolvedValue({ id: 'u-1' } as never);
    const response = await middleware(request(path));
    expect(locationOf(response)).toBe('');
  });
});
