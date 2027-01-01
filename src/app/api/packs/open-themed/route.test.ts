import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  guard: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.session }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mocks.guard }));
vi.mock('@/lib/server/rotating-pack-opening', () => ({ openRotatingPack: mocks.open }));

import { rotatingPacksOnSale } from '@/lib/packs/rotation';
import { CORE_THEMED_PACKS } from '@/lib/packs/themed';
import { POST } from './route';

function post(body: unknown): Request {
  return new Request('https://example.test/api/packs/open-themed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const onSale = () => rotatingPacksOnSale()[0]!;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue('player');
  mocks.guard.mockResolvedValue({ allowed: true });
  mocks.open.mockImplementation(async () => Response.json({ purchaseId: 'p' }, { status: 201 }));
});

describe('POST /api/packs/open-themed', () => {
  it('requires sign-in', async () => {
    mocks.session.mockResolvedValue(null);
    expect((await POST(post({ theme: onSale().slug }))).status).toBe(401);
    expect(mocks.guard).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('opens a weekly pack on sale, with the price the shop showed', async () => {
    const response = await POST(post({ theme: onSale().slug, expectedCost: 75 }));
    expect(response.status).toBe(201);
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith(
      'player',
      expect.objectContaining({ slug: onSale().slug, kind: 'rotating' }),
      75,
    );
  });

  it('passes no price when the request has none', async () => {
    await POST(post({ theme: onSale().slug, expectedCost: '75' }));
    expect(mocks.open).toHaveBeenCalledWith('player', expect.anything(), null);
  });

  it.each(['not-a-theme', '', ...CORE_THEMED_PACKS.map((pack) => pack.slug)])(
    'refuses "%s", which is not on sale, and lists the packs that are',
    async (theme) => {
      const response = await POST(post({ theme }));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: 'THEME_NOT_ON_SALE',
        available: rotatingPacksOnSale().map((pack) => pack.slug),
      });
      expect(mocks.guard).not.toHaveBeenCalled();
      expect(mocks.open).not.toHaveBeenCalled();
    },
  );

  it('answers 400 to a body that is not JSON', async () => {
    expect((await POST(post('{'))).status).toBe(400);
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('opens nothing when the guard says no', async () => {
    mocks.guard.mockResolvedValue({
      allowed: false,
      message: 'Too many packs.',
      status: 429,
      code: 'RATE_LIMITED',
    });
    const response = await POST(post({ theme: onSale().slug }));
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('answers 500 without details when the opening fails', async () => {
    mocks.open.mockRejectedValue(new Error('database is down'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await POST(post({ theme: onSale().slug }));
    log.mockRestore();
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('database');
  });
});
