import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { resolveShowcase, updateShowcase, updateShowcaseGallery } from './showcase';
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
    pageUrl: 'https://en.wikipedia.org/wiki/Example_article',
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

describe('updateShowcaseGallery', () => {
  const copyOf = (id: string) => ({
    id,
    isFullArt: false,
    isShiny: false,
    card: { atk: 100, def: 50, rarity: 'RARE' },
  });
  const saved = () => mocks.update.mock.calls.at(-1)?.[0].data;

  beforeEach(() => {
    mocks.update.mockReset().mockResolvedValue({});
    mocks.count.mockReset().mockResolvedValue(6000);
    mocks.copies
      .mockReset()
      .mockImplementation(async ({ where }) =>
        where.id.in.filter((id: string) => id.startsWith('mine')).map(copyOf),
      );
    mocks.user.mockReset().mockResolvedValue({
      showcaseCards: ['mine-0', 'mine-1', '', 'mine-3', 'mine-4'],
      showcaseSnapshots: {
        '4': { copyId: 'mine-4', atk: 7, def: 7, rarity: 'PC', isShiny: true, pinnedAt: 'then' },
      },
      showcaseGalleryNames: [],
      showcaseLayouts: [],
    });
  });

  it('stores a large layout, moving a card out of the other gallery with its frozen stats', async () => {
    const cardIds = ['mine-0', 'mine-1', 'mine-3', 'mine-4', 'mine-5', 'mine-6'];
    expect(await updateShowcaseGallery('me', 0, { layout: 'grid', cardIds })).toBe('ok');
    const data = saved();
    expect(data.showcaseLayouts).toEqual(['grid']);
    expect(data.showcaseCards.slice(0, 5)).toEqual(['mine-0', 'mine-1', 'mine-3', 'mine-4', '']);
    expect(data.showcaseCards.slice(40, 43)).toEqual(['mine-5', 'mine-6', '']);
    expect(data.showcaseSnapshots['3']).toMatchObject({ copyId: 'mine-4', atk: 7, isShiny: true });
    expect(data.showcaseGalleryNames).toBeUndefined();
  });

  it('unpins the cards a smaller layout has no place for', async () => {
    expect(await updateShowcaseGallery('me', 0, { layout: 'podium' })).toBe('ok');
    expect(saved().showcaseCards.slice(0, 5)).toEqual(['mine-0', 'mine-1', '', '', 'mine-4']);
  });

  it('changes only the name when only a name is sent', async () => {
    expect(await updateShowcaseGallery('me', 1, { name: ' Space ' })).toBe('ok');
    expect(saved()).toEqual({ showcaseGalleryNames: ['Gallery 1', 'Space'] });
  });

  it('refuses a locked gallery, a card of someone else and an empty name', async () => {
    expect(await updateShowcaseGallery('me', 2, { name: 'Space' })).toBe('locked');
    expect(await updateShowcaseGallery('me', 0, { cardIds: ['theirs'] })).toBe('not_owned');
    expect(await updateShowcaseGallery('me', 0, { name: ' ' })).toBe('bad_name');
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
