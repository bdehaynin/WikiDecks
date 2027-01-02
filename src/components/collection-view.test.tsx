// @vitest-environment jsdom
import type * as ApiClient from '@/lib/api-client';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  preview: vi.fn(),
  discard: vi.fn(),
  coins: vi.fn(),
  notify: vi.fn(),
  manage: vi.fn(),
  favorite: vi.fn(),
}));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'player' } }, status: 'authenticated' }),
}));
vi.mock('./player-provider', () => ({
  usePlayer: () => ({ coins: 10, setCoins: mocks.coins }),
  PLAYER_AUCTION_SALE_EVENT: 'sale',
}));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));
vi.mock('./tag-color-provider', () => ({ useTagColors: () => ({ colors: {} }) }));
vi.mock('./wiki-card', () => ({
  WikiCard: ({ card, action }: { card: { displayTitle: string }; action?: React.ReactNode }) => (
    <div>
      {card.displayTitle}
      {action}
    </div>
  ),
}));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  getCollection: mocks.load,
  previewCommonDiscard: mocks.preview,
  discardCommonCards: mocks.discard,
  manageCollection: mocks.manage,
  setFavorite: mocks.favorite,
}));
import { collectionPath, FIRST_COLLECTION_QUERY } from '@/lib/api-client';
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
it('keeps collection actions together and offers tags as tick boxes that combine with OR', async () => {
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

  fireEvent.click(await screen.findByRole('button', { name: 'Tags: All tags' }));
  const animals = screen.getByRole('checkbox', { name: '#Animals (12)' });
  const gaming = screen.getByRole('checkbox', { name: '#Gaming (6)' });
  expect(screen.queryByRole('combobox', { name: 'Tag' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Select multiple' })).toBeTruthy();
  fireEvent.click(animals);
  fireEvent.click(gaming);
  expect(animals.getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('button', { name: 'Tags: 2 tags' })).toBeTruthy();
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(
      expect.objectContaining({ tags: ['Animals', 'Gaming'], untagged: false }),
    ),
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'Untagged' }));
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(
      expect.objectContaining({ tags: ['Animals', 'Gaming'], untagged: true }),
    ),
  );
});
it('filters to the cards that friends want, when they want some', async () => {
  const answer = {
    cards: [],
    totalCount: 10,
    filteredCount: 0,
    coins: 10,
    userTags: [],
    userCollections: [],
  };
  mocks.load.mockResolvedValue({ ...answer, friendsWant: 0 });
  const { unmount } = render(<CollectionView />);
  await screen.findByRole('button', { name: 'Duplicates' });
  await waitFor(() => expect(mocks.load).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Friends want' })).toBeNull();
  unmount();
  mocks.load.mockResolvedValue({ ...answer, friendsWant: 3 });
  render(<CollectionView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Friends want' }));
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(expect.objectContaining({ friendsWant: true })),
  );
});
it('reads the totals, tags and sets once, not at every filter', async () => {
  const answer = {
    cards: [],
    totalCount: 100,
    filteredCount: 0,
    coins: 10,
    userTags: [],
    userCollections: [],
  };
  mocks.load.mockResolvedValue(answer);
  mocks.load.mockResolvedValueOnce({
    ...answer,
    userTags: ['Animals'],
    stats: {
      total: 100,
      totalUnique: 90,
      rarityCounts: {},
      tagOptions: [{ name: 'Animals', color: '#f59e0b', cardCount: 12 }],
    },
  });
  render(<CollectionView />);
  await screen.findByText(/100 copies · 90 unique/);
  expect(mocks.load).toHaveBeenLastCalledWith(
    expect.objectContaining({ stats: true, facets: true }),
  );

  const rarities = screen.getByRole('group', { name: 'Rarity filter' });
  // One more card than before: a sale ended meanwhile.
  mocks.load.mockResolvedValueOnce({ ...answer, totalCount: 101 });
  fireEvent.click(within(rarities).getByRole('button', { name: 'Rare' }));
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(
      expect.objectContaining({ stats: false, facets: false }),
    ),
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Tags: All tags' }));
  expect(screen.getByRole('checkbox', { name: '#Animals (12)' })).toBeTruthy();

  fireEvent.click(within(rarities).getByRole('button', { name: 'Legendary' }));
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(
      expect.objectContaining({ stats: true, facets: true }),
    ),
  );
});
it('puts the card size beside Select multiple and opens Clean up toward the screen', async () => {
  render(<CollectionView />);
  const select = await screen.findByRole('button', { name: 'Select multiple' });
  const actions = select.parentElement!;
  expect(within(actions).getByRole('group', { name: 'Card size' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clean up' }));
  const menu = screen.getByRole('menu', { name: 'Clean up' });
  expect(menu.className).toContain('left-0');
  expect(menu.className).not.toContain('right-0');
  const tradeUp = within(menu).getByRole('menuitem', { name: 'Trade up duplicates' });
  expect(tradeUp.getAttribute('href')).toBe('/collection/trade-up');
});
it('keeps the top of the collection short on phones', async () => {
  mocks.load.mockResolvedValueOnce({
    cards: [],
    totalCount: 157,
    filteredCount: 0,
    coins: 10,
    userTags: [],
    userCollections: [],
    stats: { total: 157, totalUnique: 127, rarityCounts: {}, tagOptions: [] },
  });
  render(<CollectionView />);

  // One line gives the count, and phones fold the filters behind a button.
  await screen.findByText(/157 copies · 127 unique/);
  const filters = document.getElementById('collection-filters');
  const toggle = screen.getByRole('button', { name: 'Filters' });
  expect(filters?.className).toContain('max-sm:hidden');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(filters?.className).not.toContain('max-sm:hidden');
  // The search label is read aloud but not drawn; tags and sort share
  // the next line, so the filters stay short.
  expect(screen.getByText('Search', { selector: 'label' }).className).toContain('sr-only');
  const tags = screen.getByRole('button', { name: 'Tags: All tags' });
  const sort = screen.getByRole('button', { name: 'Sort: Rarity' });
  expect(tags.closest('.grid')).toBe(sort.closest('.grid'));
});
it('shows every rarity as a short code on phones, named in full for screen readers', async () => {
  render(<CollectionView />);
  const group = await screen.findByRole('group', { name: 'Rarity filter' });
  for (const [name, code] of [
    ['Common', 'C'],
    ['Uncommon', 'U'],
    ['Rare', 'R'],
    ['Super Rare', 'SR'],
    ['Ultra Rare', 'UR'],
    ['Legendary', 'L'],
  ] as const) {
    const chip = within(group).getByRole('button', { name });
    expect(within(chip).getByText(code).className).toContain('sm:hidden');
  }
});
describe('category filter', () => {
  const names = ['Indian sportsmen', 'French sportsmen', 'Landmarks in Paris'];
  beforeEach(() => {
    mocks.load.mockResolvedValue({
      cards: [copy('a1', 'a')],
      totalCount: 100,
      filteredCount: 4,
      coins: 10,
      userTags: [],
      userCollections: names,
      userCollectionCounts: {
        'Indian sportsmen': 1,
        'French sportsmen': 3,
        'Landmarks in Paris': 2,
      },
    });
  });
  it('filters by every category containing the typed word, also for Select all', async () => {
    render(<CollectionView />);
    const field = await screen.findByRole('combobox', { name: 'Category' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'sports' } });
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'All matching “sports”4',
      'French sportsmen3',
      'Indian sportsmen1',
    ]);
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() =>
      expect(mocks.load).toHaveBeenLastCalledWith(
        expect.objectContaining({ category: null, categoryText: 'sports' }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Select multiple' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Select all/ }));
    await waitFor(() =>
      expect(mocks.load).toHaveBeenLastCalledWith(
        expect.objectContaining({ categoryText: 'sports', limit: 500 }),
      ),
    );
  });
  it('picks one category and clears it again', async () => {
    render(<CollectionView />);
    const field = await screen.findByRole('combobox', { name: 'Category' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'paris' } });
    fireEvent.click(screen.getByRole('option', { name: /Landmarks in Paris/ }));
    await waitFor(() =>
      expect(mocks.load).toHaveBeenLastCalledWith(
        expect.objectContaining({ category: 'Landmarks in Paris', categoryText: null }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Clear category' }));
    await waitFor(() =>
      expect(mocks.load).toHaveBeenLastCalledWith(
        expect.objectContaining({ category: null, categoryText: null }),
      ),
    );
  });
  it('drops typed text that was never picked', async () => {
    render(<CollectionView />);
    const field = (await screen.findByRole('combobox', { name: 'Category' })) as HTMLInputElement;
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'volcano' } });
    expect(screen.queryAllByRole('option')).toEqual([]);
    fireEvent.blur(field);
    expect(field.value).toBe('');
  });
});
async function openConfirmation() {
  render(<CollectionView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Clean up' }));
  const item = screen.getByRole('menuitem', { name: /Discard non-favorite Commons/ });
  await waitFor(() => expect(item.hasAttribute('disabled')).toBe(false));
  fireEvent.click(item);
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
  fireEvent.click(screen.getByRole('button', { name: 'Tags: All tags' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Untagged' }));
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(
      expect.objectContaining({ untagged: true, offset: 0 }),
    ),
  );
  expect(await screen.findByText('Page 1 / 3')).toBeTruthy();
});

function copy(id: string, cardId: string, extra: Record<string, unknown> = {}) {
  return {
    userCardId: id,
    id: cardId,
    displayTitle: `Card ${cardId}`,
    variant: { isFullArt: false, isShiny: false },
    inAuction: false,
    isFavorite: false,
    lockReason: null,
    tags: [],
    ...extra,
  };
}

describe('favorites', () => {
  it('filters to favorites with a toggle instead of a sort', async () => {
    render(<CollectionView />);
    expect(screen.queryByRole('radio', { name: 'Favorites' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Favorites only' }));
    await waitFor(() =>
      expect(mocks.load).toHaveBeenLastCalledWith(
        expect.objectContaining({ favoritesOnly: true, sort: 'rarity' }),
      ),
    );
  });

  it('stars every copy of a stack at once and shows no lock labels in the grid', async () => {
    mocks.manage.mockResolvedValue({ updated: 2, skipped: 0 });
    mocks.load.mockResolvedValue({
      cards: [
        copy('a1', 'a', { isFavorite: true, lockReason: 'Favorite' }),
        copy('a2', 'a'),
        copy('b1', 'b', { lockReason: 'Auction' }),
      ],
      totalCount: 3,
      filteredCount: 3,
      coins: 10,
      userTags: [],
      userCollections: [],
    });
    render(<CollectionView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Favorite Card a' }));
    await waitFor(() =>
      expect(mocks.manage).toHaveBeenCalledWith({ action: 'favorite', ids: ['a1', 'a2'] }),
    );
    expect(screen.queryByText(/Locked/)).toBeNull();
  });
});

it('selects every matching copy across pages for bulk actions', async () => {
  mocks.manage.mockResolvedValue({ updated: 3, skipped: 0 });
  const page = {
    cards: [copy('a1', 'a')],
    totalCount: 3,
    filteredCount: 3,
    coins: 10,
    userTags: [],
    userCollections: [],
  };
  mocks.load.mockResolvedValue(page);
  render(<CollectionView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Select multiple' }));
  mocks.load.mockResolvedValueOnce({
    ...page,
    cards: [copy('a1', 'a'), copy('b1', 'b', { isFavorite: true }), copy('c1', 'c')],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Select all 3' }));
  await waitFor(() =>
    expect(mocks.load).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 500, offset: 0 })),
  );
  await screen.findByRole('button', { name: 'Add tag (3)' });
  // Each action counts what it would change; the favorite is kept from discard.
  expect(screen.getByRole('button', { name: 'Favorite (2)' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove tag (0)' }).hasAttribute('disabled')).toBe(
    true,
  );
  expect(screen.getByRole('button', { name: /Discard \(2\) for \+2/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Unfavorite (1)' }));
  await waitFor(() =>
    expect(mocks.manage).toHaveBeenCalledWith({
      action: 'unfavorite',
      ids: ['a1', 'b1', 'c1'],
    }),
  );
});

it('lets the player choose how many copies of a pile are selected', async () => {
  mocks.manage.mockResolvedValue({ updated: 2, skipped: 0, coins: 12, coinsCredited: 2 });
  mocks.load.mockResolvedValue({
    cards: [
      copy('a1', 'a', { isFavorite: true, lockReason: 'Favorite' }),
      copy('a2', 'a'),
      copy('a3', 'a'),
      copy('a4', 'a'),
      copy('b1', 'b'),
    ],
    totalCount: 5,
    filteredCount: 5,
    coins: 10,
    userTags: [],
    userCollections: [],
  });
  render(<CollectionView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Select multiple' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Select Card a' }));
  const stepper = screen.getByRole('group', { name: 'Copies of Card a selected' });
  expect(within(stepper).getByText('4/4')).toBeTruthy();
  const fewer = within(stepper).getByRole('button', { name: /one copy fewer/ });
  const more = within(stepper).getByRole('button', { name: /one copy more/ });
  expect(more.hasAttribute('disabled')).toBe(true);
  for (let taps = 0; taps < 3; taps++) fireEvent.click(fewer);
  // It stops at one copy, so a stray tap cannot bring the whole pile back.
  expect(within(stepper).getByText('1/4')).toBeTruthy();
  expect(fewer.hasAttribute('disabled')).toBe(true);
  fireEvent.click(more);

  // The favorite copy is the last one picked, so it is not in a selection of two.
  fireEvent.click(screen.getByRole('button', { name: /Discard \(2\) for/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Discard cards' }));
  await waitFor(() =>
    expect(mocks.manage).toHaveBeenCalledWith({ action: 'discard', ids: ['a2', 'a3'] }),
  );
});

it('shows no copy stepper on a single card and drops a part-selected pile on tap', async () => {
  mocks.load.mockResolvedValue({
    cards: [copy('a1', 'a'), copy('a2', 'a'), copy('b1', 'b')],
    totalCount: 3,
    filteredCount: 3,
    coins: 10,
    userTags: [],
    userCollections: [],
  });
  render(<CollectionView />);
  fireEvent.click(await screen.findByRole('button', { name: 'Select multiple' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Select Card b' }));
  expect(screen.queryByRole('group', { name: 'Copies of Card b selected' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Select Card a' }));
  fireEvent.click(screen.getByRole('button', { name: /one copy fewer of Card a/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Deselect Card a' }));
  expect(screen.queryByRole('group', { name: 'Copies of Card a selected' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Add tag (1)' })).toBeTruthy();
});

describe('empty collection', () => {
  it('points a new player to their free packs', async () => {
    mocks.load.mockResolvedValueOnce({
      cards: [],
      totalCount: 0,
      filteredCount: 0,
      coins: 10,
      userTags: [],
      userCollections: [],
    });
    render(<CollectionView />);
    const link = await screen.findByRole('link', { name: /open your free packs/i });
    expect(link.getAttribute('href')).toBe('/pack');
  });

  it('hides the card tools until the player owns a card', async () => {
    mocks.load.mockResolvedValueOnce({
      cards: [],
      totalCount: 0,
      filteredCount: 0,
      coins: 10,
      userTags: [],
      userCollections: [],
    });
    render(<CollectionView />);
    await screen.findByRole('link', { name: /open your free packs/i });
    expect(screen.getByRole('button', { name: 'Select multiple' }).closest('.hidden')).toBeTruthy();
    expect(screen.getByRole('searchbox').closest('.hidden')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Collection statistics' })).toBeNull();
  });
});

describe('coming back to the page', () => {
  const answer = (title: string) => ({
    cards: [{ ...copy(`copy-${title}`, title), displayTitle: title }],
    totalCount: 5,
    filteredCount: 1,
    pileTotal: 1,
    coins: 10,
    userTags: [],
    userCollections: [],
  });
  const never = () => new Promise(() => undefined);

  it('shows the cards of the last visit while they are read again', async () => {
    mocks.load.mockResolvedValue(answer('Earth'));
    render(<CollectionView />);
    await screen.findByText('Earth');
    cleanup();
    mocks.load.mockImplementation(never);
    render(<CollectionView />);
    expect(screen.getByText('Earth')).toBeTruthy();
  });

  it('does not take the cards of a filter for the whole collection', async () => {
    mocks.load.mockImplementation(async (query: { favoritesOnly: boolean }) =>
      answer(query.favoritesOnly ? 'Mars' : 'Earth'),
    );
    render(<CollectionView />);
    await screen.findByText('Earth');
    fireEvent.click(screen.getByRole('button', { name: 'Favorites only' }));
    await screen.findByText('Mars');
    mocks.load.mockImplementation(never);
    fireEvent.click(screen.getByRole('button', { name: 'Favorites only' }));
    cleanup();
    render(<CollectionView />);
    expect(screen.queryByText('Mars')).toBeNull();
    expect(screen.getByText('Earth')).toBeTruthy();
  });
});

it('starts with the request that the page asks for early', async () => {
  render(<CollectionView />);
  await waitFor(() => expect(mocks.load).toHaveBeenCalled());
  expect(collectionPath(mocks.load.mock.calls[0]![0])).toBe(collectionPath(FIRST_COLLECTION_QUERY));
});
