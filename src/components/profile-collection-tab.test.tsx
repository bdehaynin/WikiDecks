// @vitest-environment jsdom
/**
 * components/profile-collection-tab.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the public collection tab: the grid renders a
 * friend's cards with their tag pills, the tag selector lists the
 * friend's own tags, and paging appends while cards remain.
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProfileCollectionTab } from './profile-collection-tab';
import { pickMenuOption } from './select-menu-testing';

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('@/lib/api-client', () => ({
  errorMessage: (cause: unknown, fallback: string) =>
    cause instanceof Error ? cause.message : fallback,
  getPublicInventory: vi.fn(),
  toDisplayCardFromInventory: (row: {
    card: Record<string, unknown>;
    acquiredAt: string | null;
  }) => ({
    ...row.card,
    categories: [],
    pageUrl: 'https://example.com/card',
    isFavorite: false,
    acquiredAt: row.acquiredAt,
    degraded: [],
  }),
}));

import { getPublicInventory } from '@/lib/api-client';

const mockedInventory = vi.mocked(getPublicInventory);

function inventoryCard(userCardId: string, title: string, tags: string[] = []) {
  return {
    userCardId,
    side: 'SENDER' as const,
    acquiredAt: new Date().toISOString(),
    tags,
    card: {
      id: `card-${userCardId}`,
      wikiTitle: title,
      displayTitle: title,
      snippet: `${title} summary`,
      imageUrl: null,
      rarity: 'COMMON',
      rarityLabel: 'Common',
      raritySlug: 'common',
      atk: 10,
      def: 10,
      power: 25,
      pageviews: 100,
      isSensitive: false,
    },
  };
}

const BOARD = {
  user: { id: 'u-pal', username: 'Pal' },
  userTags: [] as string[],
  userCollections: [] as string[],
  totalCount: 0,
  returnedCount: 0,
  note: '',
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('ProfileCollectionTab', () => {
  it('keeps the latest sort results when an older request finishes last', async () => {
    let finishOlder!: (value: Awaited<ReturnType<typeof getPublicInventory>>) => void;
    mockedInventory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOlder = resolve;
        }),
    );
    mockedInventory.mockResolvedValueOnce({
      ...BOARD,
      cards: [inventoryCard('new', 'Grace Hopper')],
      totalCount: 1,
      returnedCount: 1,
    });
    render(<ProfileCollectionTab userId="u-pal" />);
    pickMenuOption('Sort profile collection', 'Name');
    await screen.findByText('Grace Hopper');
    await act(async () => {
      finishOlder({
        ...BOARD,
        cards: [inventoryCard('old', 'Ada Lovelace')],
        totalCount: 99,
        returnedCount: 1,
      });
    });
    expect(screen.getByText('Grace Hopper')).toBeTruthy();
    expect(screen.queryByText('Ada Lovelace')).toBeNull();
    expect(screen.queryByRole('button', { name: /show more/i })).toBeNull();
  });

  it('stacks duplicates and pages by stack', async () => {
    mockedInventory.mockResolvedValue({
      ...BOARD,
      cards: [{ ...inventoryCard('c-1', 'Ada Lovelace'), pileCount: 7 }],
      totalCount: 9,
      pileTotal: 3,
      returnedCount: 1,
    });
    render(<ProfileCollectionTab userId="u-pal" />);
    expect((await screen.findByLabelText('7 copies')).textContent).toBe('+6');
    expect(screen.getByText('Showing 1 of 3.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show more (2 remaining)' }));
    await waitFor(() =>
      expect(mockedInventory).toHaveBeenLastCalledWith(
        'u-pal',
        expect.objectContaining({ piles: true, offset: 1 }),
      ),
    );
  });

  it('grids cards with tag pills and the friend tag filter', async () => {
    mockedInventory.mockResolvedValue({
      ...BOARD,
      cards: [inventoryCard('c-1', 'Ada Lovelace', ['fire'])],
      totalCount: 1,
      returnedCount: 1,
      userTags: ['fire'],
    });
    render(<ProfileCollectionTab userId="u-pal" />);
    expect(await screen.findByText('Ada Lovelace')).toBeTruthy();
    // The tag shows twice: once as a card pill, once as a filter pill - with
    // no leading '#', unlike what the player typed when creating it.
    expect(screen.getAllByText('fire')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'fire' })).toBeTruthy();
    expect(mockedInventory).toHaveBeenCalledWith(
      'u-pal',
      expect.objectContaining({ q: '', tag: null, category: null, limit: 60, offset: 0 }),
    );
  });

  it('filters by rarity and by a typed category', async () => {
    mockedInventory.mockResolvedValue({
      ...BOARD,
      cards: [inventoryCard('c-1', 'Ada Lovelace')],
      totalCount: 1,
      returnedCount: 1,
      userCollections: ['Physics'],
    });
    render(<ProfileCollectionTab userId="u-pal" />);
    expect(await screen.findByText('Ada Lovelace')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Rare' }));
    const field = screen.getByRole('combobox', { name: 'Category' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'phys' } });
    fireEvent.click(screen.getByRole('option', { name: /Physics/ }));
    await waitFor(() =>
      expect(mockedInventory).toHaveBeenLastCalledWith(
        'u-pal',
        expect.objectContaining({ rarity: 'RARE', category: 'Physics' }),
      ),
    );
  });

  it('leaves out the cards the player already has, on a friend’s collection only', async () => {
    mockedInventory.mockResolvedValue({
      ...BOARD,
      cards: [inventoryCard('c-1', 'Ada Lovelace')],
      totalCount: 1,
      returnedCount: 1,
    });
    const { unmount } = render(<ProfileCollectionTab userId="u-pal" />);
    await screen.findByText('Ada Lovelace');
    expect(screen.queryByRole('button', { name: "Cards you don't have" })).toBeNull();
    unmount();

    render(<ProfileCollectionTab userId="u-pal" tradeWith="Pal" />);
    await screen.findByText('Ada Lovelace');
    mockedInventory.mockResolvedValue({ ...BOARD, cards: [] });
    fireEvent.click(screen.getByRole('button', { name: "Cards you don't have" }));
    expect(await screen.findByText('No cards match those filters.')).toBeTruthy();
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-pal',
      expect.objectContaining({ missing: true }),
    );
  });

  it('appends further pages while cards remain', async () => {
    mockedInventory
      .mockResolvedValueOnce({
        ...BOARD,
        cards: [inventoryCard('c-1', 'Ada Lovelace')],
        totalCount: 2,
        returnedCount: 1,
      })
      .mockResolvedValueOnce({
        ...BOARD,
        cards: [inventoryCard('c-2', 'Grace Hopper')],
        totalCount: 2,
        returnedCount: 1,
      });
    render(<ProfileCollectionTab userId="u-pal" />);
    await screen.findByText('Ada Lovelace');
    fireEvent.click(await screen.findByRole('button', { name: /show more \(1 remaining\)/i }));
    expect(await screen.findByText('Grace Hopper')).toBeTruthy();
    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /show more/i })).toBeNull();
  });
});
