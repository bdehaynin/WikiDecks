/**
 * app/api/crafting/trade-up/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for trade-up crafting: auth, input validation and every
 * engine outcome. The engine is mocked - instance consumption truth lives
 * in the transactional service, validation truth in
 * `lib/server/crafting.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { tradeUp } from '@/lib/server/crafting';
import { POST } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/crafting', async (importOriginal) => {
  const actual = (await (importOriginal as () => Promise<Record<string, unknown>>)()) as Record<
    string,
    unknown
  >;
  return { ...actual, tradeUp: vi.fn() };
});

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedTradeUp = vi.mocked(tradeUp);

const IDS = ['a', 'b', 'c', 'd', 'e'];

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

function post(body?: unknown): Request {
  return new Request('http://localhost/api/crafting/trade-up', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('POST /api/crafting/trade-up', () => {
  it('requires sign-in', async () => {
    expect((await POST(post({ userCardIds: IDS }))).status).toBe(401);
    expect(mockedTradeUp).not.toHaveBeenCalled();
  });

  it('rejects duplicate recipes before touching the engine', async () => {
    mockedUserId.mockResolvedValue('u-1');
    expect((await POST(post({ userCardIds: ['a', 'b', 'c', 'd', 'a'] }))).status).toBe(400);
    expect(mockedTradeUp).not.toHaveBeenCalled();
  });

  it('maps a tier-price mismatch to 400 with the expected count', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedTradeUp.mockResolvedValue({
      kind: 'wrong_count',
      expected: 10,
      actual: 5,
    } as Awaited<ReturnType<typeof tradeUp>>);
    const res = await POST(post({ userCardIds: IDS }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; code: string; expected: number };
    expect(body.code).toBe('WRONG_COUNT');
    expect(body.expected).toBe(10);
    expect(body.error).toMatch(/exactly 10 copies/);
  });

  it('mints the higher-tier instance at 201 with its inheritance tag', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedTradeUp.mockResolvedValue({
      kind: 'ok',
      reward: {
        id: 'card-x',
        wikiTitle: 'X',
        displayTitle: 'X',
        snippet: '',
        extract: '',
        imageUrl: null,
        pageUrl: 'https://en.wikipedia.org/wiki/X',
        rarity: 'RARE',
        rarityLabel: 'Rare',
        raritySlug: 'rare',
        atk: 80,
        def: 60,
        power: 165,
        pageviews: 500,
        categories: ['Physics'],
        variant: { isFullArt: false, isShiny: false },
        newToCollection: true,
        userCardId: 'copy-new',
      },
      consumedCount: 5,
      inheritedTag: 'Physics',
    });
    const res = await POST(post({ userCardIds: IDS }));
    expect(res.status).toBe(201);
    expect(mockedTradeUp).toHaveBeenCalledWith('u-1', IDS);
    const body = (await res.json()) as { consumedCount: number; inheritedTag: string | null };
    expect(body.consumedCount).toBe(5);
    expect(body.inheritedTag).toBe('Physics');
  });

  it.each([
    ['not_found', 404],
    ['not_owned', 403],
    ['mixed_rarity', 409],
    ['no_higher_tier', 409],
    ['wrong_count', 400],
    ['locked', 409],
    ['exhausted', 409],
  ])('maps %s to %i', async (kind, status) => {
    mockedUserId.mockResolvedValue('u-1');
    mockedTradeUp.mockResolvedValue({ kind } as Awaited<ReturnType<typeof tradeUp>>);
    expect((await POST(post({ userCardIds: IDS }))).status).toBe(status);
  });

  it('identifies active-battle copies in the conflict response', async () => {
    mockedUserId.mockResolvedValue('u-1');
    mockedTradeUp.mockResolvedValue({
      kind: 'locked',
      reason: 'IN_BATTLE',
    } as Awaited<ReturnType<typeof tradeUp>>);
    const res = await POST(post({ userCardIds: IDS }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(expect.objectContaining({ code: 'COPY_IN_BATTLE' }));
  });
});
