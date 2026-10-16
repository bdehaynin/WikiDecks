/**
 * app/api/crafting/trade-up-bulk/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for bulk trade-ups: auth, recipe validation (shape only - the
 * tier price is engine-checked) and engine outcome mapping. The engine is
 * mocked.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { tradeUpBulk } from '@/lib/server/crafting';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/crafting', async (importOriginal) => {
  const actual = (await (importOriginal as () => Promise<Record<string, unknown>>)()) as Record<
    string,
    unknown
  >;
  return { ...actual, tradeUpBulk: vi.fn() };
});

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedBulk = vi.mocked(tradeUpBulk);

const TEN = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

function post(body?: unknown): Request {
  return new Request('http://localhost/api/crafting/trade-up-bulk', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('POST /api/crafting/trade-up-bulk', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ userCardIds: TEN }))).status).toBe(401);
    expect(mockedBulk).not.toHaveBeenCalled();
  });

  it('rejects empty recipes before touching the engine', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ userCardIds: [] }))).status).toBe(400);
    expect(mockedBulk).not.toHaveBeenCalled();
  });

  it('maps a tier-price mismatch to 400 with the expected count', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedBulk.mockResolvedValue({
      kind: 'wrong_count',
      expected: 10,
      actual: 7,
    } as Awaited<ReturnType<typeof tradeUpBulk>>);
    const res = await POST(post({ userCardIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; code: string; expected: number };
    expect(body.code).toBe('WRONG_COUNT');
    expect(body.expected).toBe(10);
    expect(body.error).toMatch(/sets of 10 cards/);
  });

  it('crafts every group in one batch at 201', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedBulk.mockResolvedValue({
      kind: 'ok',
      crafts: [
        { reward: { id: 'x', displayTitle: 'X' }, inheritedTag: 'Physics' },
        { reward: { id: 'y', displayTitle: 'Y' }, inheritedTag: null },
      ],
      consumedCount: 10,
    } as Awaited<ReturnType<typeof tradeUpBulk>>);
    const res = await POST(post({ userCardIds: TEN }));
    expect(res.status).toBe(201);
    expect(mockedBulk).toHaveBeenCalledWith('u-1', TEN);
    const body = (await res.json()) as { craftCount: number; consumedCount: number };
    expect(body.craftCount).toBe(2);
    expect(body.consumedCount).toBe(10);
  });

  it.each([
    ['not_found', 409],
    ['not_owned', 403],
    ['mixed_rarity', 409],
    ['no_higher_tier', 409],
    ['wrong_count', 400],
    ['locked', 409],
    ['exhausted', 409],
    ['too_large', 400],
  ])('maps %s to %i', async (kind, status) => {
    mockedUserId.mockResolvedValue('u-1');
    mockedBulk.mockResolvedValue({ kind } as Awaited<ReturnType<typeof tradeUpBulk>>);
    expect((await POST(post({ userCardIds: TEN }))).status).toBe(status);
  });

  it('identifies active-battle copies in the conflict response', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedBulk.mockResolvedValue({
      kind: 'locked',
      reason: 'IN_BATTLE',
    } as Awaited<ReturnType<typeof tradeUpBulk>>);
    const res = await POST(post({ userCardIds: TEN }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(expect.objectContaining({ code: 'COPY_IN_BATTLE' }));
  });
});
