import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const mock = vi.hoisted(() => ({
  userId: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
  draw: vi.fn(),
  guard: vi.fn(),
  claim: vi.fn(),
  grant: vi.fn(),
  activity: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mock.userId }));
vi.mock('@/lib/server/pack-opener', () => ({ openPackFromDefinition: mock.draw }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mock.guard }));
vi.mock('@/lib/server/pull-discoveries', () => ({
  flagDiscoveries: (_userId: string, cards: unknown[]) => Promise.resolve(cards),
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    contestResult: { findMany: mock.findMany, findFirst: mock.findFirst },
    $transaction: mock.transaction,
  },
}));

const card = { id: 'article', wikiTitle: 'Article', displayTitle: 'Article', rarity: 'COMMON' };

function request(body: unknown) {
  return new Request('https://example.test/api/contests/prize-pack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.userId.mockResolvedValue('winner');
  mock.findMany.mockResolvedValue([{ id: 'r1', weekKey: '2026-12-21', rank: 1 }]);
  mock.findFirst.mockResolvedValue({ id: 'r1', weekKey: '2026-12-21', proPackOpenedAt: null });
  mock.guard.mockResolvedValue({ allowed: true });
  mock.draw.mockResolvedValue({
    source: 'database',
    seed: 'test',
    cards: Array(15).fill(card),
    variants: Array(15).fill({ isShiny: false, isFullArt: false }),
    deliveredRarities: Array(15).fill('COMMON'),
  });
  mock.claim.mockResolvedValue({ count: 1 });
  mock.grant.mockResolvedValue({ count: 15 });
  mock.transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn({
      contestResult: { updateMany: mock.claim },
      playerActivity: { create: mock.activity },
      card: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      userCard: { createMany: mock.grant },
    }),
  );
});

describe('contest prize pack', () => {
  it('lists the sealed packs with the theme they were won in', async () => {
    const body = await (await GET()).json();
    expect(body.packs).toEqual([
      { resultId: 'r1', weekKey: '2026-12-21', themeName: expect.any(String), rank: 1 },
    ]);
    expect(mock.findMany.mock.calls[0]![0].where).toMatchObject({
      userId: 'winner',
      proPack: true,
      proPackOpenedAt: null,
    });
  });

  it('opens 15 cards with PRO odds, dated inside the week they were won', async () => {
    const response = await POST(request({ resultId: 'r1' }));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.opening.cards).toHaveLength(15);
    expect(mock.draw.mock.calls[0]![0]).toMatchObject({ id: 'contest-pro', cardCount: 15 });
    expect(mock.claim.mock.calls[0]![0].where).toMatchObject({ id: 'r1', proPackOpenedAt: null });
    const copies = mock.grant.mock.calls[0]![0].data as Array<{ acquiredAt: Date }>;
    expect(copies).toHaveLength(15);
    expect(copies[0]!.acquiredAt.toISOString()).toBe('2026-12-27T23:59:59.999Z');
  });

  it('never opens the same pack twice', async () => {
    mock.claim.mockResolvedValue({ count: 0 });
    const response = await POST(request({ resultId: 'r1' }));
    expect(response.status).toBe(409);
    expect(mock.grant).not.toHaveBeenCalled();
  });

  it('refuses a pack that was already opened without drawing', async () => {
    mock.findFirst.mockResolvedValue({
      id: 'r1',
      weekKey: '2026-12-21',
      proPackOpenedAt: new Date(),
    });
    expect((await POST(request({ resultId: 'r1' }))).status).toBe(409);
    expect(mock.draw).not.toHaveBeenCalled();
  });

  it("refuses someone else's prize", async () => {
    mock.findFirst.mockResolvedValue(null);
    expect((await POST(request({ resultId: 'r1' }))).status).toBe(404);
    expect(mock.draw).not.toHaveBeenCalled();
  });

  it('keeps the prize for a short draw', async () => {
    mock.draw.mockResolvedValue({ source: 'database', cards: [card], variants: [] });
    expect((await POST(request({ resultId: 'r1' }))).status).toBe(503);
    expect(mock.transaction).not.toHaveBeenCalled();
  });
});
