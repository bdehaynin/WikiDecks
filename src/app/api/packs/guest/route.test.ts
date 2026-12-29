/**
 * app/api/packs/guest/route.test.ts
 * ---------------------------------------------------------------------------
 * One free pack per browser: the same five cards when asked again, nothing
 * for players who are signed in, and a limit per address.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GUEST_PACK_COOKIE } from '@/lib/guest-pack';

const mock = vi.hoisted(() => ({
  userId: vi.fn(),
  cookie: vi.fn(),
  read: vi.fn(),
  open: vi.fn(),
  attempt: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: mock.cookie }) }));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mock.userId }));
vi.mock('@/lib/server/guest-packs', () => ({
  readGuestPack: mock.read,
  openGuestPack: mock.open,
}));
vi.mock('@/lib/server/shared-rate-limit', () => ({ guestPackLimiter: { attempt: mock.attempt } }));
vi.mock('@/lib/server/request-timing', () => ({
  timedRoute:
    (_name: string, handler: (request: Request, timer: { mark: () => void }) => unknown) =>
    (request: Request) =>
      handler(request, { mark: () => undefined }),
}));

import { POST } from './route';

const TOKEN = 'c'.repeat(43);
const OPENING = { seed: 'pack-1', cards: [{ id: 'c1' }] };

function post(body?: string) {
  return POST(
    new Request('https://example.test/api/packs/guest', {
      method: 'POST',
      ...(body === undefined ? {} : { body }),
      headers: { 'x-forwarded-for': '203.0.113.9' },
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mock.userId.mockResolvedValue(null);
  mock.read.mockResolvedValue({ kind: 'none' });
  mock.attempt.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mock.open.mockResolvedValue({ token: TOKEN, opening: OPENING });
});

describe('POST /api/packs/guest', () => {
  it('opens a pack and leaves its token in a cookie scripts cannot read', async () => {
    const response = await post();
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ opening: OPENING });
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`${GUEST_PACK_COOKIE}=${TOKEN}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
  });

  it.each([
    ['{"source":"link:rarran"}', 'link:rarran'],
    ['{"source":"<script>"}', null],
    ['not json', null],
    [undefined, null],
  ])('keeps where the visitor came from: %s', async (body, source) => {
    expect((await post(body)).status).toBe(201);
    expect(mock.open).toHaveBeenCalledWith(source);
  });

  it('shows the same cards again instead of drawing new ones', async () => {
    mock.cookie.mockReturnValue({ value: TOKEN });
    mock.read.mockResolvedValue({ kind: 'waiting', opening: OPENING });
    const response = await post();
    expect(response.status).toBe(200);
    expect(mock.read).toHaveBeenCalledWith(TOKEN);
    expect(mock.open).not.toHaveBeenCalled();
  });

  it.each([
    ['SIGNED_IN', 409, () => mock.userId.mockResolvedValue('u-1')],
    ['CLAIMED', 409, () => mock.read.mockResolvedValue({ kind: 'claimed' })],
    [
      'RATE_LIMITED',
      429,
      () => mock.attempt.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 }),
    ],
  ] as const)('refuses with %s before any draw', async (code, status, arrange) => {
    arrange();
    const response = await post();
    expect(response.status).toBe(status);
    expect(((await response.json()) as { code: string }).code).toBe(code);
    expect(mock.open).not.toHaveBeenCalled();
  });

  it('says so when the catalogue has nothing to give', async () => {
    mock.open.mockResolvedValue(null);
    const response = await post();
    expect(response.status).toBe(503);
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});
