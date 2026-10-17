import { expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  count: vi.fn(),
  copies: vi.fn(),
  update: vi.fn(),
}));
vi.mock('@/lib/prisma', () => {
  const tx = {
    $queryRaw: vi.fn(),
    user: { findUnique: mocks.user, update: mocks.update },
    userCard: { count: mocks.count, findMany: mocks.copies },
  };
  return { prisma: { ...tx, $transaction: vi.fn((run) => run(tx)) } };
});
import { resolveShowcase, updateShowcase } from './showcase';
it('preserves sensitive flags and owned printing variants without loading full article text', () => {
  const input: Parameters<typeof resolveShowcase>[0] = {
    storedIds: ['', 'copy'],
    slots: 5,
    themeId: 'default',
    themeIds: [],
    copies: [
      {
        id: 'copy',
        isFullArt: true,
        isShiny: true,
        card: {
          id: 'card',
          wikiTitle: 'Example article',
          displayTitle: 'Example',
          snippet: 'Short summary',
          pageviews: 1000,
          pageUrl: null,
          imageUrl: null,
          customImageUrl: null,
          rarity: 'RARE',
          atk: 100,
          def: 50,
          isSensitive: true,
        },
      },
    ],
  };
  const result = resolveShowcase(input);
  expect(resolveShowcase({ ...input, storedIds: [] }).cards).toEqual([]);
  expect(result.cards[0]).toMatchObject({
    id: 'card',
    slotIndex: 1,
    userCardId: 'copy',
    snippet: 'Short summary',
    isSensitive: true,
    variant: { isFullArt: false, isShiny: true },
    pageUrl: 'https://en.wikipedia.org/wiki/Example%20article',
  });
  expect(result.cards[0]).not.toHaveProperty('extract');
});

it('never auto-fills an empty showcase from owned copies', () => {
  expect(
    resolveShowcase({ storedIds: [], slots: 5, themeId: 'default', themeIds: [], copies: [] })
      .cards,
  ).toEqual([]);
});

it('persists an exact slot without treating empty slots as owned card IDs', async () => {
  mocks.user.mockResolvedValue({
    id: 'player',
    coins: 100,
    showcaseSlots: 5,
    showcaseCards: [],
    showcaseSnapshots: {},
    showcaseGalleryNames: [],
    showcaseTheme: 'default_slate',
    showcaseThemes: ['default_slate'],
  });
  mocks.count.mockResolvedValue(1);
  mocks.copies.mockResolvedValue([
    {
      id: 'copy',
      isFullArt: false,
      isShiny: false,
      card: {
        id: 'card',
        wikiTitle: 'Earth',
        displayTitle: 'Earth',
        snippet: 'Planet',
        pageviews: 1,
        pageUrl: null,
        imageUrl: null,
        customImageUrl: null,
        rarity: 'RARE',
        atk: 100,
        def: 50,
        isSensitive: false,
      },
    },
  ]);
  mocks.update.mockResolvedValue({});
  expect((await updateShowcase('player', ['', 'copy', '', ''], 'default_slate')).kind).toBe('ok');
  expect(mocks.count).toHaveBeenCalledWith({ where: { userId: 'player' } });
  expect(mocks.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ showcaseCards: ['', 'copy', '', ''] }),
    }),
  );
});

it('freezes attack, defense, rarity and shiny state while continuing to recheck copy ownership', () => {
  const copy = {
    id: 'copy',
    isFullArt: false,
    isShiny: false,
    card: {
      id: 'card',
      wikiTitle: 'Earth',
      displayTitle: 'Earth',
      snippet: 'Planet',
      pageviews: 1,
      pageUrl: null,
      imageUrl: null,
      customImageUrl: null,
      rarity: 'ULTRA_RARE' as const,
      atk: 900,
      def: 800,
      isSensitive: false,
    },
  };
  const input = {
    storedIds: ['copy'],
    slots: 4,
    totalCards: 5001,
    themeId: 'default_slate',
    themeIds: [],
    copies: [copy],
    galleryNames: ['Worlds'],
    snapshots: {
      '0': {
        copyId: 'copy',
        atk: 100,
        def: 50,
        rarity: 'RARE',
        isShiny: true,
        isFullArt: true,
        pinnedAt: '2026-10-14',
      },
    },
  };
  const result = resolveShowcase(input);
  expect(result.slots).toBe(8);
  expect(result.galleries?.[0]?.name).toBe('Worlds');
  expect(result.cards[0]).toMatchObject({
    atk: 100,
    def: 50,
    rarity: 'RARE',
    variant: { isShiny: true, isFullArt: false },
  });
  expect(resolveShowcase({ ...input, copies: [] }).cards).toEqual([]);
});
