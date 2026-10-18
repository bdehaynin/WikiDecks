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
vi.mock('./trade-up-panel', () => ({
  // The discard action lives in the trade-up panel now; render just that button.
  TradeUpPanel: ({
    onDiscardCommons,
    discardCommonsBusy,
    discardCommonsDisabled,
  }: {
    onDiscardCommons?: () => void;
    discardCommonsBusy?: boolean;
    discardCommonsDisabled?: boolean;
  }) => (
    <button
      type="button"
      onClick={onDiscardCommons}
      disabled={discardCommonsBusy || discardCommonsDisabled}
    >
      Discard non-favorite Commons
    </button>
  ),
}));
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
it('does not repeat the WikiCoins balance beside the collection selection controls', async () => {
  render(<CollectionView />);
  expect(await screen.findByRole('button', { name: 'Select multiple' })).toBeTruthy();
  expect(screen.queryByText('WikiCoins')).toBeNull();
});
it('keeps collection actions together and offers tag filters in a dropdown', async () => {
  mocks.load.mockResolvedValueOnce({
    cards: [],
    totalCount: 100,
    filteredCount: 0,
    coins: 10,
    userTags: ['Animals', 'Gaming'],
    userCollections: [],
    stats: {
      total: 100,
      totalUnique: 90,
      rarityCounts: {},
      tagOptions: [
        { name: 'Animals', color: '#f59e0b', cardCount: 12 },
        { name: 'Gaming', color: '#22c55e', cardCount: 6 },
      ],
    },
  });
  render(<CollectionView />);

  const select = await screen.findByRole('combobox', { name: 'Tag' });
  expect(select.querySelectorAll('option')).toHaveLength(4);
  expect(screen.getByRole('option', { name: '#Animals (12)' })).toBeTruthy();
  expect(screen.getByRole('option', { name: '#Gaming (6)' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Category sets & rewards' }).parentElement).toBe(
    screen.getByRole('button', { name: 'Select multiple' }).parentElement,
  );
  fireEvent.change(select, { target: { value: '__UNTAGGED__' } });
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(expect.objectContaining({ untagged: true })),
  );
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
  fireEvent.change(screen.getByRole('combobox', { name: 'Tag' }), {
    target: { value: '__UNTAGGED__' },
  });
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(
      expect.objectContaining({ untagged: true, offset: 0 }),
    ),
  );
  expect(await screen.findByText('Page 1 / 3')).toBeTruthy();
});
