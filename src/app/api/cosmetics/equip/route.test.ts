/**
 * app/api/cosmetics/equip/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for cosmetic equipping: auth, slot validation and every
 * engine outcome. Ownership truth lives in `lib/server/cosmetics.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { equipCosmetic } from '@/lib/server/cosmetics';
import { POST } from './route';

const shop = vi.hoisted(() => ({ COSMETICS_SHOP_OPEN: true }));
vi.mock('@/lib/cosmetics-switch', () => shop);
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/cosmetics', async (importOriginal) => {
  const actual = (await (importOriginal as () => Promise<Record<string, unknown>>)()) as Record<
    string,
    unknown
  >;
  return { ...actual, equipCosmetic: vi.fn() };
});

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedEquip = vi.mocked(equipCosmetic);

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

function post(body?: unknown): Request {
  return new Request('http://localhost/api/cosmetics/equip', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('POST /api/cosmetics/equip', () => {
  it('answers 404 while the shop is shelved', async () => {
    shop.COSMETICS_SHOP_OPEN = false;
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ slot: 'mat', cosmeticId: 'mat-neon-cyberpunk' }))).status).toBe(404);
    shop.COSMETICS_SHOP_OPEN = true;
  });

  it('requires sign-in', async () => {
    expect((await POST(post({ slot: 'mat', cosmeticId: 'x' }))).status).toBe(401);
  });

  it('validates the slot', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ slot: 'chair', cosmeticId: 'x' }))).status).toBe(400);
    expect(mockedEquip).not.toHaveBeenCalled();
  });

  it('equips at 200', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedEquip.mockResolvedValue({ kind: 'ok', slot: 'mat', cosmeticId: 'mat-neon-cyberpunk' });
    const res = await POST(post({ slot: 'mat', cosmeticId: 'mat-neon-cyberpunk' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slot: 'mat', cosmeticId: 'mat-neon-cyberpunk' });
  });

  it.each([
    ['unknown_item', 404],
    ['wrong_slot', 400],
    ['not_owned', 403],
    ['pro_required', 403],
    ['not_found', 401],
  ])('maps %s to %i', async (kind, status) => {
    mockedUserId.mockResolvedValue('u-1');
    mockedEquip.mockResolvedValue({ kind } as Awaited<ReturnType<typeof equipCosmetic>>);
    expect((await POST(post({ slot: 'mat', cosmeticId: 'x' }))).status).toBe(status);
  });
});
