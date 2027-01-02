/**
 * app/api/auth/username-available/route.test.ts
 * ---------------------------------------------------------------------------
 * The name check answers people without an account too, within a limit.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';

import { GET } from './route';

const getCurrentUserId = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findFirst: vi.fn() } } }));

const find = vi.mocked(prisma.user.findFirst);

function ask(name: string, ip = '198.51.100.1') {
  return GET(
    new Request(`http://localhost/api/auth/username-available?u=${encodeURIComponent(name)}`, {
      headers: { 'x-forwarded-for': ip },
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue(null);
  find.mockResolvedValue(null);
});

describe('GET /api/auth/username-available', () => {
  it('answers someone signing up, whatever the case of the name', async () => {
    expect(await (await ask('Ada')).json()).toEqual({ available: true, state: 'available' });
    expect(find.mock.calls[0]?.[0]?.where).toEqual({
      username: { equals: 'Ada', mode: 'insensitive' },
    });
    find.mockResolvedValue({ id: 'u-1' } as never);
    expect(await (await ask('ada')).json()).toEqual({ available: false, state: 'taken' });
  });

  it('counts the name of the player asking as free', async () => {
    getCurrentUserId.mockResolvedValue('u-1');
    await ask('Ada');
    expect(find.mock.calls[0]?.[0]?.where).toMatchObject({ id: { not: 'u-1' } });
  });

  it('refuses a malformed or reserved name without asking the database', async () => {
    expect((await (await ask('a b')).json()).state).toBe('invalid');
    expect((await (await ask('Admin')).json()).state).toBe('blocked');
    expect(find).not.toHaveBeenCalled();
  });

  it('stops a script going through names, but not the next person', async () => {
    for (let count = 0; count < 300; count += 1) await ask('Ada', '198.51.100.2');
    const refused = await ask('Ada', '198.51.100.2');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('Retry-After')).toBeTruthy();
    expect((await ask('Ada', '198.51.100.3')).status).toBe(200);
  });
});
