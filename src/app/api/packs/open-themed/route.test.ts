import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  guard: vi.fn(),
  query: vi.fn(),
  transaction: vi.fn(),
  debit: vi.fn(),
  createCopies: vi.fn(),
  createPurchase: vi.fn(),
  findUser: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.session }));
vi.mock('@/lib/server/pack-action-guard', () => ({ guardPackAction: mocks.guard }));
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: mocks.query, $transaction: mocks.transaction },
}));

import { POST } from './route';

function card(id: string, index: number) {
  return {
    poolSize: 12,
    id,
    wikiTitle: `Card ${index}`,
    displayTitle: `Card ${index}`,
    snippet: `Description ${index}`,
    isSensitive: false,
    imageUrl: null,
    customImageUrl: null,
    pageUrl: null,
    rarity: 'COMMON',
    atk: 40 + index,
    def: 35 + index,
    pageviews: 1000 + index,
    categories: ['Physics'],
  };
}

function post(body: unknown): Request {
  return new Request('https://example.test/api/packs/open-themed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue('player');
  mocks.guard.mockResolvedValue({ allowed: true });
  mocks.query.mockResolvedValue(
    Array.from({ length: 5 }, (_, index) => card(`card-${index}`, index)),
  );
  mocks.debit.mockResolvedValue({ count: 1 });
  mocks.createCopies.mockResolvedValue({ count: 5 });
  mocks.createPurchase.mockResolvedValue({
    id: 'purchase',
    createdAt: new Date('2026-10-13T00:00:00Z'),
  });
  mocks.findUser.mockResolvedValue({ coins: 100 });
  mocks.transaction.mockImplementation(async (operation: (tx: unknown) => unknown) =>
    operation({
      user: { updateMany: mocks.debit, findUnique: mocks.findUser },
      userCard: { createMany: mocks.createCopies },
      packPurchase: { create: mocks.createPurchase },
    }),
  );
});

describe('POST /api/packs/open-themed', () => {
  it('requires sign-in before querying the catalogue', async () => {
    mocks.session.mockResolvedValue(null);
    const response = await POST(post({ theme: 'science-tech' }));
    expect(response.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('uses indexed normalized categories and returns only a seeded bounded sample', async () => {
    const response = await POST(post({ theme: 'science-tech' }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.slots).toHaveLength(5);
    expect(mocks.transaction).toHaveBeenCalledOnce();

    const template = mocks.query.mock.calls[0]?.[0] as TemplateStringsArray;
    const sql = template.join('?');
    expect(sql).toContain('"categoryKeys" &&');
    expect(sql).toContain('ORDER BY md5(card."id" || ?), card."id"');
    expect(sql).not.toContain('SELECT * FROM "cards"');
    expect(mocks.query.mock.calls[0]).toContainEqual([
      'science',
      'technology',
      'physics',
      'computer science',
    ]);
    expect(mocks.query.mock.calls[0]).toContain(5);
  });

  it('preserves the too-small-pool response without charging', async () => {
    mocks.query.mockResolvedValue(
      Array.from({ length: 4 }, (_, index) => ({ ...card(`small-${index}`, index), poolSize: 4 })),
    );
    const response = await POST(post({ theme: 'science-tech' }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'THEME_POOL_TOO_SMALL', poolSize: 4 });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('rejects unknown themes before querying the database', async () => {
    const response = await POST(post({ theme: 'not-a-theme' }));
    expect(response.status).toBe(400);
    expect(mocks.query).not.toHaveBeenCalled();
  });
});
