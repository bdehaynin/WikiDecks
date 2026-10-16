// @vitest-environment jsdom
import type * as ApiClient from '@/lib/api-client';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  preview: vi.fn(),
  discard: vi.fn(),
  coins: vi.fn(),
  notify: vi.fn(),
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'player' } }, status: 'authenticated' }),
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ coins: 10, setCoins: mocks.coins }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('./tag-color-provider', () => ({ useTagColors: () => ({ colors: {} }) }));
vi.mock('./trade-up-panel', () => ({ TradeUpPanel: () => null }));
vi.mock('./wiki-card', () => ({ WikiCard: () => null }));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  getCollection: mocks.load,
  previewCommonDiscard: mocks.preview,
  discardCommonCards: mocks.discard,
}));
import { CollectionView } from './collection-view';
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  mocks.load.mockResolvedValue({
    cards: [],
    totalCount: 100,
    filteredCount: 0,
    coins: 10,
    userTags: [],
    userCollections: [],
  });
  mocks.preview.mockResolvedValue({
    count: 72,
    coinsCredited: 72,
    before: '2026-10-13T00:00:00.000Z',
  });
  mocks.discard.mockResolvedValue({ discarded: 72, coinsCredited: 72, coins: 82 });
});

describe('collection card sizes', () => {
  beforeEach(() => {
    mocks.load.mockResolvedValue({
      cards: [
        {
          id: 'earth',
          userCardId: 'earth-copy',
          displayTitle: 'Earth',
          rarity: 'COMMON',
          variant: { isShiny: false, isFullArt: false },
          tags: [],
          inAuction: false,
          isFavorite: false,
        },
      ],
      totalCount: 1,
      filteredCount: 1,
      coins: 10,
      userTags: [],
      userCollections: [],
    });
  });

  it('defaults to the current large view and changes size without reloading inventory', async () => {
    render(<CollectionView />);
    const grid = await screen.findByRole('list', { name: 'Your cards' });
    expect(screen.getByRole('button', { name: 'Large cards' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Select multiple' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all on page' }));
    const calls = mocks.load.mock.calls.length;
    for (const size of ['Small', 'Medium', 'Large']) {
      fireEvent.click(screen.getByRole('button', { name: `${size} cards` }));
      expect(grid.getAttribute('data-card-size')).toBe(size.toLowerCase());
      expect(
        screen.getByRole('button', { name: `${size} cards` }).getAttribute('aria-pressed'),
      ).toBe('true');
    }
    expect(mocks.load).toHaveBeenCalledTimes(calls);
    expect(screen.getByRole('button', { name: 'Add tag' }).hasAttribute('disabled')).toBe(false);
  });

  it('remembers the selected view on the next visit', async () => {
    const view = render(<CollectionView />);
    await screen.findByRole('list', { name: 'Your cards' });
    fireEvent.click(screen.getByRole('button', { name: 'Small cards' }));
    view.unmount();
    render(<CollectionView />);
    await waitFor(() =>
      expect(screen.getByRole('list', { name: 'Your cards' }).getAttribute('data-card-size')).toBe(
        'small',
      ),
    );
  });

  it("ignores another account's preference and invalid saved values", async () => {
    window.localStorage.setItem('wikidecks:collection-card-size:other-player', 'small');
    window.localStorage.setItem('wikidecks:collection-card-size:player', 'invalid');
    render(<CollectionView />);
    expect(
      (await screen.findByRole('list', { name: 'Your cards' })).getAttribute('data-card-size'),
    ).toBe('large');
  });

  it('still changes the view when browser storage is blocked', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      render(<CollectionView />);
      const grid = await screen.findByRole('list', { name: 'Your cards' });
      fireEvent.click(screen.getByRole('button', { name: 'Medium cards' }));
      expect(grid.getAttribute('data-card-size')).toBe('medium');
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });
});
async function openConfirmation() {
  render(<CollectionView />);
  const button = screen.getByRole('button', { name: 'Discard non-favorite Commons' });
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false));
  fireEvent.click(button);
  return screen.findByRole('dialog', { name: 'Discard non-favorite Common cards?' });
}
describe('discard confirmation', () => {
  it('uses the server count across the entire collection and cancel deletes nothing', async () => {
    await openConfirmation();
    expect(screen.getByText(/Permanently discard 72 Common card copies/)).toBeDefined();
    expect(screen.getByText(/72 WikiCoins/)).toBeDefined();
    expect(mocks.discard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.discard).not.toHaveBeenCalled();
  });
  it('discards only after confirmation and updates the balance', async () => {
    await openConfirmation();
    fireEvent.click(screen.getByRole('button', { name: 'Discard cards' }));
    await waitFor(() =>
      expect(mocks.discard).toHaveBeenCalledWith({
        count: 72,
        coinsCredited: 72,
        before: '2026-10-13T00:00:00.000Z',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.coins).toHaveBeenCalledWith(82);
  });
  it('disables confirmation when there are no eligible cards', async () => {
    mocks.preview.mockResolvedValue({
      count: 0,
      coinsCredited: 0,
      before: '2026-10-13T00:00:00.000Z',
    });
    await openConfirmation();
    expect(screen.getByRole('button', { name: 'Discard cards' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(mocks.discard).not.toHaveBeenCalled();
  });
});

it('pages in groups of 50 and resets to the first page when filtering untagged cards', async () => {
  mocks.load.mockImplementation(async (query: { offset: number }) => ({
    cards: [
      {
        id: `card-${query.offset}`,
        userCardId: `copy-${query.offset}`,
        displayTitle: 'Earth',
        variant: { isShiny: false, isFullArt: false },
        tags: [],
        inAuction: false,
        isFavorite: false,
      },
    ],
    totalCount: 101,
    filteredCount: 101,
    coins: 10,
    userTags: [],
    userCollections: [],
  }));
  render(<CollectionView />);
  expect(await screen.findByText('Page 1 / 3')).toBeTruthy();
  expect(mocks.load).toHaveBeenCalledWith(
    expect.objectContaining({ limit: 50, offset: 0, sort: 'rarity' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(await screen.findByText('Page 2 / 3')).toBeTruthy();
  expect(mocks.load).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 50 }));
  fireEvent.click(screen.getByRole('button', { name: 'Untagged' }));
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(
      expect.objectContaining({ untagged: true, offset: 0 }),
    ),
  );
  expect(await screen.findByText('Page 1 / 3')).toBeTruthy();
});

it('shows unique and extra copies in the header and rarity counts on the filters', async () => {
  mocks.load.mockResolvedValue({
    cards: [],
    totalCount: 137,
    filteredCount: 0,
    coins: 10,
    userTags: [],
    userCollections: [],
    stats: {
      total: 137,
      totalUnique: 93,
      rarityCounts: { COMMON: 0, PC: 42, RARE: 52, SUPER_RARE: 4, ULTRA_RARE: 3, LEGENDARY: 36 },
      tagOptions: [],
    },
  });
  render(<CollectionView />);
  expect(await screen.findByText(/93 unique/)).toBeTruthy();
  expect(screen.getByText(/93 unique/).textContent).toContain('44 extra copies');
  expect(screen.getByRole('button', { name: 'Uncommon (42)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Common (0)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Legendary (36)' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Collection statistics' })).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Manage tags' })).toHaveLength(1);
});
