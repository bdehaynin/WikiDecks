import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ executeRaw: vi.fn(), count: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { $executeRaw: mocks.executeRaw, profileWishlist: { count: mocks.count } },
}));

import { countUnplayableWishes, linkWishlistCards } from './wishlist-links';

function sqlText(call: unknown[]): string {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]];
  return strings.reduce((text, part, index) => {
    const value = values[index] as unknown;
    if (value === undefined) return text + part;
    if (value && typeof value === 'object' && 'sql' in value && 'values' in value) {
      const fragment = value as { sql: string; values: unknown[] };
      return (
        text + part + fragment.sql.replace(/\$\d+|\?/g, () => `'${String(fragment.values[0])}'`)
      );
    }
    return text + part + `'${String(value)}'`;
  }, '');
}

beforeEach(() => vi.clearAllMocks());

describe('linkWishlistCards', () => {
  it("links one player's title-only wishes to existing cards", async () => {
    mocks.executeRaw.mockResolvedValue(3);
    expect(await linkWishlistCards({ userId: 'u-1' })).toBe(3);
    const sql = sqlText(mocks.executeRaw.mock.calls[0]!);
    expect(sql).toContain('w."cardId" IS NULL');
    expect(sql).toContain('c."wikiTitle" = w."wikiTitle"');
    expect(sql).toContain(`w."userId" = 'u-1'`);
    expect(sql).toContain('NOT EXISTS');
  });

  it('links every wish for one article', async () => {
    mocks.executeRaw.mockResolvedValue(1);
    await linkWishlistCards({ wikiTitle: 'Niels Bohr' });
    expect(sqlText(mocks.executeRaw.mock.calls[0]!)).toContain(`w."wikiTitle" = 'Niels Bohr'`);
  });
});

describe('countUnplayableWishes', () => {
  it('counts wishes still without a card', async () => {
    mocks.count.mockResolvedValue(42);
    expect(await countUnplayableWishes('u-1')).toBe(42);
    expect(mocks.count).toHaveBeenCalledWith({ where: { userId: 'u-1', cardId: null } });
  });
});
