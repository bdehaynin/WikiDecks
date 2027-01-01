// @vitest-environment node
/**
 * middleware.test.ts
 * ---------------------------------------------------------------------------
 * Access-control contract: signed-out visitors only reach the landing and
 * auth pages (everything else bounces to the landing sign-in, keeping
 * the target as callbackUrl); signed-in visitors never
 * see the landing/auth pages (they go to `/pack`).
 */

import { readdirSync, readFileSync } from 'node:fs';

import { getToken } from 'next-auth/jwt';
import { unstable_doesMiddlewareMatch as runsFor } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  config,
  isOpenPage,
  isSharedCardPath,
  isSharedRecapPath,
  MEMBER_SECTIONS,
  middleware,
  PUBLIC_PAGES,
} from './middleware';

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
    '/auctions',
    '/guilds',
    '/pack',
    '/settings',
    '/trades',
    '/messages',
    '/friends',
    '/profile',
    '/rewards',
    '/rewards/rankings',
    '/pro',
  ])('redirects %s to the landing sign-in, keeping the target', async (path) => {
    const response = await middleware(request(path));
    expect(response.status).toBe(307);
    const location = new URL(locationOf(response));
    expect(location.pathname).toBe('/');
    expect(location.searchParams.get('auth')).toBe('login');
    expect(location.searchParams.get('callbackUrl')).toBe(path);
  });

  it('offers an account first to someone invited by a player', async () => {
    const response = await middleware(request('/guilds?invite=abc'));
    const location = new URL(locationOf(response));
    expect(location.searchParams.get('auth')).toBe('register');
    expect(location.searchParams.get('callbackUrl')).toBe('/guilds?invite=abc');
  });

  it('lets a friend with the link into a group battle, and into no other battle', async () => {
    expect(locationOf(await middleware(request('/battle/group/P7APGC')))).toBe('');
    for (const path of ['/battle', '/battle/group', '/battle/b1', '/battle/group/P7APGC/x'])
      expect((await middleware(request(path))).status).toBe(307);
  });

  it('keeps the query string of a shared link', async () => {
    const response = await middleware(request('/profile/alice?tab=decks'));
    const location = new URL(locationOf(response));
    expect(location.searchParams.get('callbackUrl')).toBe('/profile/alice?tab=decks');
  });

  it.each([
    '/',
    '/first-pack',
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

describe('addresses that do not exist', () => {
  it('reach the 404 page signed out, not the sign-in form', async () => {
    mockedGetToken.mockResolvedValue(null);
    for (const path of ['/nope', '/card', '/colection/sets']) {
      expect(locationOf(await middleware(request(path)))).toBe('');
    }
  });

  it('every section with a page is open on purpose or behind sign-in', () => {
    const sections = readdirSync('src/app', { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) =>
        readdirSync(`src/app/${name}`, { recursive: true }).some((file) =>
          String(file).endsWith('page.tsx'),
        ),
      );
    const open = sections.filter(
      (name) => isOpenPage(`/${name}`) || PUBLIC_PAGES.has(`/${name}`) || name === 'card',
    );
    expect(sections.filter((name) => !open.includes(name) && !MEMBER_SECTIONS.has(name))).toEqual(
      [],
    );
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

  it.each(['/', '/first-pack', '/login', '/register'])(
    'sends %s to the pack stage',
    async (path) => {
      const response = await middleware(request(path));
      expect(response.status).toBe(307);
      expect(locationOf(response)).toBe('http://localhost/pack');
    },
  );

  it.each(['/collection', '/pack', '/rewards', '/settings'])(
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

describe('when it runs', () => {
  const rsc = { rsc: '1' };
  const cookies = { '__Secure-next-auth.session-token': 'x' };

  it('leaves moves inside the site alone when the browser holds a sign-in cookie', () => {
    for (const url of ['/auctions', '/battle/abc', '/profile/ada?tab=wishlist', '/guilds']) {
      expect(runsFor({ config, url, headers: rsc, cookies }), url).toBe(false);
      expect(
        runsFor({ config, url, headers: rsc, cookies: { 'next-auth.session-token': 'x' } }),
        url,
      ).toBe(false);
    }
  });

  it('checks every page load, and every move without the cookie', () => {
    for (const url of ['/welcome', '/auctions', '/battle/abc', '/admin', '/login']) {
      expect(runsFor({ config, url, cookies }), url).toBe(true);
      expect(runsFor({ config, url, headers: rsc }), url).toBe(true);
      expect(runsFor({ config, url }), url).toBe(true);
    }
  });

  it('leaves the home page to the network, unless the browser may be signed in', () => {
    for (const url of ['/', '/?ref=abc', '/?auth=login']) {
      expect(runsFor({ config, url }), url).toBe(false);
      expect(runsFor({ config, url, headers: rsc }), url).toBe(false);
      expect(runsFor({ config, url, cookies }), url).toBe(true);
    }
  });

  it('always checks the entry pages and the pages that draw their data on the server', () => {
    for (const url of ['/', '/first-pack', '/login', '/register', '/admin', '/admin/coins']) {
      expect(runsFor({ config, url, headers: rsc, cookies }), url).toBe(true);
    }
  });

  it('never runs for the API, shared cards and files', () => {
    for (const url of ['/api/auctions', '/card/abc', '/sw.js', '/_next/static/x.js']) {
      expect(runsFor({ config, url }), url).toBe(false);
    }
  });

  // A page skipped above must hold nothing private: a made-up cookie is enough to read it.
  it('knows every page that reads something on the server', () => {
    const pages = readdirSync('src/app', { recursive: true })
      .map(String)
      .filter((file) => file.endsWith('page.tsx'))
      .filter((file) =>
        /@\/lib\/(server|prisma|auth)['/]|getServerSession|next\/headers|landing-page/.test(
          readFileSync(`src/app/${file}`, 'utf8'),
        ),
      )
      .filter((file) => !file.startsWith('admin'));
    expect(pages.sort()).toEqual([
      'card/[id]/page.tsx', // public
      'catalog/page.tsx', // public
      'first-pack/page.tsx', // public
      'pack/page.tsx', // the packs on sale, the same for everyone
      'page.tsx', // the landing page
      'recap/[code]/page.tsx', // public, by signed link
      'reset-password/page.tsx', // public
      'welcome/page.tsx', // the landing page
    ]);
  });
});
