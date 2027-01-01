import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ user: vi.fn(), query: vi.fn(), claims: vi.fn() }));

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: mocks.user }));
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: mocks.query, categoryRewardClaim: { findMany: mocks.claims } },
}));

import { activeRotation, firstPackCost, toThemedPack } from '@/lib/packs/rotation';
import { GET } from './route';

const entries = activeRotation(new Date());
const slugs = entries.map((entry) => entry.theme.slug);
const cost = (index: number) => toThemedPack(entries[index]!).cost;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue('me');
  mocks.claims.mockResolvedValue([]);
});

describe('GET /api/packs/rotation/me', () => {
  it('needs a session', async () => {
    mocks.user.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it('puts each theme with its own counts, price and album steps', async () => {
    expect(slugs.length).toBeGreaterThan(1);
    mocks.query.mockImplementation(async (strings: TemplateStringsArray) =>
      strings.join('').includes('rotating_theme_cards')
        ? [{ slug: slugs[1], owned: 12 }]
        : [{ packId: `themed:${slugs[1]}`, dry: 0 }],
    );
    mocks.claims.mockResolvedValue([{ category: `theme-album:${slugs[1]}:10` }]);

    const { themes } = await (await GET()).json();
    expect(themes.map((theme: { slug: string }) => theme.slug)).toEqual(slugs);
    // Never opened: nothing owned, half price.
    expect(themes[0]).toMatchObject({
      owned: 0,
      dryPacks: 0,
      price: firstPackCost(cost(0)),
      fullPrice: cost(0),
      albumClaimed: [],
    });
    // Opened, and the last pack held a Super Rare or better: full price, no dry pack.
    expect(themes[1]).toMatchObject({
      owned: 12,
      dryPacks: 0,
      price: cost(1),
      albumClaimed: [10],
    });
    // However many themes are on sale.
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.claims).toHaveBeenCalledTimes(1);
  });
});
