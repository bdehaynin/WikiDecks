/**
 * Bot gating on monthly boosters: the shared limiter (and its Turnstile
 * step-up) answers before any article is resolved or any coin is spent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getMonthlyEditions, MONTHLY_PACK_COST } from '@/lib/packs/monthly';
import { WikipediaBudgetExceededError } from '@/lib/wikipedia';

const mock = vi.hoisted(() => ({
  userId: vi.fn(),
  guard: vi.fn(),
  titles: vi.fn(),
  resolve: vi.fn(),
  transaction: vi.fn(),
  played: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mock.userId }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mock.guard }));
vi.mock('@/lib/server/monthly-pack-source', () => ({ getMonthlyPackTitles: mock.titles }));
vi.mock('@/lib/server/wiki-card-resolver', () => ({ getOrCreateWikiCards: mock.resolve }));
vi.mock('@/lib/server/pull-discoveries', () => ({
  flagDiscoveries: async (_userId: string, cards: object[]) => cards,
}));
vi.mock('@/lib/server/request-timing', () => ({
  timedRoute:
    (_name: string, route: (request: Request, timer: object) => unknown) => (request: Request) =>
      route(request, { mark: () => {} }),
}));
vi.mock('@/lib/server/note-played', () => ({ notePlayed: mock.played }));
vi.mock('@/lib/prisma', () => ({ prisma: { $transaction: mock.transaction } }));

import { POST } from './route';

function request(body: unknown) {
  return new Request('https://example.test/api/packs/monthly', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const month = getMonthlyEditions()[0]!.month;

beforeEach(() => {
  vi.clearAllMocks();
  mock.userId.mockResolvedValue('player');
});

describe('POST /api/packs/monthly bot gating', () => {
  it.each([
    [428, 'TURNSTILE_REQUIRED'],
    [403, 'TURNSTILE_FAILED'],
    [429, 'PACK_RATE_LIMITED'],
  ] as const)('answers %i %s before resolving cards or spending', async (status, code) => {
    mock.guard.mockResolvedValue({ allowed: false, status, code, message: 'Check required.' });
    const response = await POST(request({ month, turnstileToken: 'token-1' }));
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual(expect.objectContaining({ code }));
    expect(mock.guard).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'player', token: 'token-1' }),
    );
    expect(mock.titles).not.toHaveBeenCalled();
    expect(mock.resolve).not.toHaveBeenCalled();
    expect(mock.transaction).not.toHaveBeenCalled();
  });

  it('rejects bad editions and signed-out players before the guard', async () => {
    expect((await POST(request({ month: 'soon' }))).status).toBe(400);
    mock.userId.mockResolvedValue(null);
    expect((await POST(request({ month }))).status).toBe(401);
    expect(mock.guard).not.toHaveBeenCalled();
  });
});

describe('POST /api/packs/monthly in a crowd', () => {
  it('prepares five packs at a time and turns the others away uncharged', async () => {
    mock.guard.mockResolvedValue({ allowed: true });
    let release = (_titles: string[]) => {};
    mock.titles.mockReturnValue(
      new Promise<string[]>((resolve) => {
        release = resolve;
      }),
    );
    const first = Array.from({ length: 5 }, () => POST(request({ month })));
    const sixth = await POST(request({ month }));
    expect(sixth.status).toBe(503);
    expect(await sixth.json()).toMatchObject({ code: 'MONTHLY_BUSY' });
    release([]);
    expect((await Promise.all(first)).map((response) => response.status)).toEqual([
      409, 409, 409, 409, 409,
    ]);
    // A free place again once they are done.
    expect((await POST(request({ month }))).status).toBe(409);
    expect(mock.transaction).not.toHaveBeenCalled();
  });
});

describe('POST /api/packs/monthly pays for five new cards, or for nothing', () => {
  const article = (title: string, over: object = {}) => ({
    id: `card-${title}`,
    wikiTitle: title,
    displayTitle: title,
    snippet: '',
    extract: '',
    categories: [],
    imageUrl: null,
    pageUrl: '',
    rarity: 'COMMON',
    atk: 10,
    def: 10,
    pageviews: 5,
    isSensitive: false,
    ...over,
  });
  const titles = ['A', 'B', 'C', 'D', 'E'];
  let coins: number;
  const saved = { copies: vi.fn(), purchase: vi.fn(), debit: vi.fn() };

  beforeEach(() => {
    coins = MONTHLY_PACK_COST;
    mock.guard.mockResolvedValue({ allowed: true });
    mock.titles.mockResolvedValue(titles);
    mock.resolve.mockImplementation(async (wanted: { title: string }[]) =>
      wanted.map(({ title }) => ({ kind: 'ok', card: article(title) })),
    );
    saved.debit.mockImplementation(async ({ where }) => {
      if (coins < where.coins.gte) return { count: 0 };
      coins -= where.coins.gte;
      return { count: 1 };
    });
    saved.purchase.mockResolvedValue({ id: 'purchase', createdAt: new Date() });
    mock.transaction.mockImplementation(async (work: (tx: unknown) => unknown) =>
      work({
        user: { updateMany: saved.debit, findUnique: async () => ({ coins }) },
        card: { updateMany: vi.fn() },
        userCard: { createMany: saved.copies },
        packPurchase: { create: saved.purchase },
      }),
    );
  });

  it('takes the price once and gives five different cards of that month', async () => {
    const response = await POST(request({ month }));
    expect(response.status).toBe(201);
    const pack = await response.json();
    expect(pack).toMatchObject({ cost: MONTHLY_PACK_COST, coinsRemaining: 0, month });
    const got = pack.slots.map((slot: { card: { wikiTitle: string } }) => slot.card.wikiTitle);
    expect(got.sort()).toEqual(titles);
    expect(saved.copies.mock.calls[0]![0].data).toHaveLength(5);
    expect(saved.purchase).toHaveBeenCalledOnce();
    expect(mock.played).toHaveBeenCalledWith('player');
  });

  it('gives nothing to a player one WikiCoin short', async () => {
    coins = MONTHLY_PACK_COST - 1;
    const response = await POST(request({ month }));
    expect(response.status).toBe(402);
    expect((await response.json()).error).toContain(`${MONTHLY_PACK_COST} WikiCoins`);
    expect(saved.copies).not.toHaveBeenCalled();
    expect(saved.purchase).not.toHaveBeenCalled();
    expect(coins).toBe(MONTHLY_PACK_COST - 1);
  });

  it('leaves out sensitive cards, missing articles and redirects to older ones', async () => {
    mock.titles.mockResolvedValue([...titles, 'Sensitive', 'Gone', 'Old name']);
    mock.resolve.mockImplementation(async (wanted: { title: string }[]) =>
      wanted.map(({ title }) => {
        if (title === 'Gone') return { kind: 'missing' };
        if (title === 'Old name') return { kind: 'ok', card: article('Older article') };
        return { kind: 'ok', card: article(title, { isSensitive: title === 'Sensitive' }) };
      }),
    );
    const response = await POST(request({ month }));
    expect(response.status).toBe(201);
    const pack = await response.json();
    expect(
      pack.slots.map((slot: { card: { wikiTitle: string } }) => slot.card.wikiTitle).sort(),
    ).toEqual(titles);
  });

  it('never charges for a pack it cannot fill', async () => {
    mock.resolve.mockImplementation(async (wanted: object[]) =>
      wanted.map(() => ({ kind: 'ok', card: article('A') })),
    );
    expect((await POST(request({ month }))).status).toBe(503);
    mock.resolve.mockRejectedValue(new WikipediaBudgetExceededError());
    const crowded = await POST(request({ month }));
    expect(crowded.status).toBe(503);
    expect((await crowded.json()).code).toBe('MONTHLY_BUSY');
    mock.resolve.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = await POST(request({ month }));
    expect(broken.status).toBe(500);
    expect((await broken.json()).error).toContain('You were not charged');
    expect(mock.transaction).not.toHaveBeenCalled();
  });

  it('does not charge someone who closed the page while waiting', async () => {
    const leaving = new AbortController();
    mock.resolve.mockImplementation(async (wanted: { title: string }[]) => {
      leaving.abort();
      return wanted.map(({ title }) => ({ kind: 'ok', card: article(title) }));
    });
    const left = new Request(request({ month }), { signal: leaving.signal });
    expect((await POST(left)).status).toBe(503);
    expect(mock.transaction).not.toHaveBeenCalled();
  });
});
