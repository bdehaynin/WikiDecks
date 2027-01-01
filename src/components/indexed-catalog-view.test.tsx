// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IndexedCatalogView } from './indexed-catalog-view';
import { parseCatalogUrlState } from '@/lib/catalog-url-state';
import { pickMenuOption } from './select-menu-testing';
const auth = vi.hoisted(() => ({ signedIn: false, loading: false }));
vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: auth.signedIn ? { user: { id: 'viewer' } } : null,
    status: auth.loading ? 'loading' : auth.signedIn ? 'authenticated' : 'unauthenticated',
  }),
}));
vi.mock('@/lib/use-debounced-value', () => ({ useDebouncedValue: (value: string) => value }));
vi.mock('@/lib/api-client', () => ({
  ApiError: class extends Error {
    status = 401;
  },
  discoverCard: vi.fn(),
  getCatalogue: vi.fn(),
  getOwnedTitles: vi.fn(async () => ({ owned: [] })),
  request: async (url: string) => (await fetch(url)).json(),
  errorMessage: (error: Error) => error.message,
  toDisplayCard: vi.fn(),
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({
    card,
    onSelect,
  }: {
    card: { displayTitle: string; indexedOnly?: boolean };
    onSelect: () => void;
  }) => (
    <button onClick={onSelect}>
      {card.displayTitle} {card.indexedOnly ? 'DEF pending' : ''}
    </button>
  ),
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ isPro: false }) }));
vi.mock('./cards/card-details-modal', () => ({ CardDetailsModal: () => null }));
import {
  ApiError,
  discoverCard,
  getCatalogue,
  getOwnedTitles,
  toDisplayCard,
} from '@/lib/api-client';
const request = vi.fn();
const row = (pageId: number, wikiTitle: string) => ({
  pageId,
  wikiTitle,
  rarity: 'COMMON',
  atk: 1500,
  pageviews: 1,
  card: null,
});
const result = (articles: ReturnType<typeof row>[], nextCursor: string | null = null) => ({
  articles,
  totalCount: 2,
  countByRarity: { COMMON: 2 },
  snapshotId: 'a'.repeat(32),
  nextCursor,
});
beforeEach(() => {
  vi.clearAllMocks();
  auth.signedIn = false;
  auth.loading = false;
  vi.stubGlobal('fetch', request);
  request.mockResolvedValue(Response.json(result([row(1, 'Dune (novel)')], 'next')));
});
it('hydrates a signed-in selection once and reuses the loaded card', async () => {
  auth.signedIn = true;
  vi.mocked(discoverCard).mockResolvedValue({ card: { id: 'created' } } as never);
  vi.mocked(toDisplayCard).mockReturnValue({ displayTitle: 'Dune (novel)' } as never);
  render(<IndexedCatalogView />);
  fireEvent.click(await screen.findByText('Dune (novel) DEF pending'));
  await waitFor(() => expect(discoverCard).toHaveBeenCalledWith('Dune (novel)'));
  fireEvent.click(await screen.findByText('Dune (novel)'));
  expect(discoverCard).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('dialog', { name: 'Dune (novel)' })).toBeNull();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('pages the full source catalog with its opaque cursor', async () => {
  render(<IndexedCatalogView />);
  expect(await screen.findByText('Dune (novel) DEF pending')).toBeTruthy();
  const cardSize = screen.getByRole('group', { name: 'Card size' });
  const rarity = screen.getByRole('group', { name: 'Rarity filter' });
  expect(rarity.closest('#catalog-filter-row')?.contains(cardSize)).toBe(true);
  request.mockResolvedValueOnce(Response.json(result([row(2, 'Dune Messiah')])));
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(await screen.findByText('Dune Messiah DEF pending')).toBeTruthy();
  expect(request.mock.calls[1]?.[0]).toContain('cursor=next');
  expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
});
it('keeps the cards and says so when "Show more" fails', async () => {
  render(<IndexedCatalogView />);
  await screen.findByText('Dune (novel) DEF pending');
  request.mockRejectedValueOnce(new Error('Busy.'));
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Busy.');
  expect(screen.getByText('Dune (novel) DEF pending')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Show more' })).toBeTruthy();
});
it('does not count zero cards when the catalog could not be loaded', async () => {
  request.mockReset();
  request.mockRejectedValue(new Error('Busy.'));
  render(<IndexedCatalogView />);
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
  expect(screen.queryByText(/cards found/)).toBeNull();
});
it('never writes a new card for a guest and provides an accessible article preview', async () => {
  render(<IndexedCatalogView />);
  fireEvent.click(await screen.findByText('Dune (novel) DEF pending'));
  expect(screen.getByRole('dialog', { name: 'Dune (novel)' })).toBeTruthy();
  expect(
    screen.getByRole('link', { name: /View article on Wikipedia/ }).getAttribute('href'),
  ).toContain('Dune_(novel)');
  // Signing in brings them back to the article they wanted.
  const signIn = new URL(
    screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')!,
    'https://x',
  );
  expect(signIn.searchParams.get('callbackUrl')).toBe('/catalog?q=Dune+%28novel%29');
  expect(discoverCard).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('opens a card tapped before the session is known', async () => {
  auth.loading = true;
  vi.mocked(discoverCard).mockResolvedValue({ card: { id: 'created' } } as never);
  vi.mocked(toDisplayCard).mockReturnValue({ displayTitle: 'Dune (novel)' } as never);
  render(<IndexedCatalogView />);
  expect(await screen.findByText('Dune (novel) DEF pending')).toBeTruthy();
  expect(screen.queryByText('Sign in for your wishlist')).toBeNull();
  fireEvent.click(screen.getByText('Dune (novel) DEF pending'));
  expect(await screen.findByText('Dune (novel)')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('asks a visitor who tapped before the session was known to sign in', async () => {
  auth.loading = true;
  request.mockResolvedValue(Response.json(result([row(7, 'Solaris (novel)')], 'next')));
  vi.mocked(discoverCard).mockRejectedValue(new ApiError(401, 'Sign in.', null));
  render(<IndexedCatalogView />);
  fireEvent.click(await screen.findByText('Solaris (novel) DEF pending'));
  expect(await screen.findByRole('dialog', { name: 'Solaris (novel)' })).toBeTruthy();
});
it('resets paging and shows the best match first after typing a search', async () => {
  render(<IndexedCatalogView />);
  await screen.findByText('Dune (novel) DEF pending');
  request.mockImplementation(() => Promise.resolve(Response.json(result([row(3, 'Alpha')]))));
  pickMenuOption('Sort full catalog', 'Attack: highest first');
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toContain('sort=atk-desc'));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Alpha' } });
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toContain('sort=best'));
  expect(request.mock.calls.at(-1)?.[0]).not.toContain('cursor=');
  pickMenuOption('Sort full catalog', 'Rarity');
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toContain('sort=rarity'));
});

it('keeps the wishlist beside rarity filters, preserves filters, and updates matching counts', async () => {
  auth.signedIn = true;
  render(<IndexedCatalogView />);
  await screen.findByText('2 cards found');
  const wishlist = screen.getByRole('button', { name: 'Wishlist' });
  const controls = screen.getByRole('group', { name: 'Catalog filters' });
  expect(controls.contains(wishlist)).toBe(true);
  expect(controls.contains(screen.getByRole('button', { name: 'Legendary' }))).toBe(true);

  request.mockResolvedValueOnce(
    Response.json({ ...result([]), totalCount: 1, countByRarity: { LEGENDARY: 1 } }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Legendary' }));
  await screen.findByText('1 card found');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Moon' } });
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toContain('q=Moon'));

  vi.mocked(getCatalogue).mockResolvedValue({
    cards: [],
    totalCount: 0,
    countByRarity: {},
    returnedCount: 0,
    suggestions: [],
  });
  fireEvent.click(wishlist);
  await screen.findByText('0 cards found');
  expect(getCatalogue).toHaveBeenLastCalledWith(
    expect.objectContaining({
      wishlistOnly: true,
      q: 'Moon',
      rarities: ['LEGENDARY'],
      offset: 0,
    }),
  );
  expect(screen.getByRole('button', { name: 'Wishlist' })).toBe(wishlist);
  expect(wishlist.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Legendary' }).getAttribute('aria-pressed')).toBe(
    'true',
  );
  expect(screen.getByRole('searchbox').getAttribute('value')).toBe('Moon');

  request.mockResolvedValueOnce(
    Response.json({ ...result([]), totalCount: 3, countByRarity: { LEGENDARY: 3 } }),
  );
  fireEvent.click(wishlist);
  await screen.findByText('3 cards found');
  expect(screen.getByRole('button', { name: 'Wishlist' })).toBe(wishlist);
  expect(request.mock.calls.at(-1)?.[0]).toContain('rarities=LEGENDARY');
  expect(request.mock.calls.at(-1)?.[0]).toContain('q=Moon');
});
it('says how many wishes are not playable cards yet and links the full wishlist', async () => {
  auth.signedIn = true;
  vi.mocked(getCatalogue).mockResolvedValue({
    cards: [],
    totalCount: 1,
    countByRarity: {},
    returnedCount: 0,
    suggestions: [],
    wishlistUnplayable: 42,
  });
  render(<IndexedCatalogView />);
  await screen.findByText('2 cards found');
  fireEvent.click(screen.getByRole('button', { name: 'Wishlist' }));
  const note = await screen.findByRole('note');
  expect(note.textContent).toContain("42 more articles on your wishlist aren't playable cards yet");
  expect(screen.getByRole('link', { name: 'See your whole wishlist' }).getAttribute('href')).toBe(
    '/collection/wishlist',
  );
});

it('opens on the card a site search or link asked for', async () => {
  render(<IndexedCatalogView initialQuery="Violin" />);
  await screen.findByText('Dune (novel) DEF pending');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('Violin');
  expect(request.mock.calls[0]?.[0]).toContain('q=Violin');
});

it('hides owned articles for a signed-in player and says how many', async () => {
  auth.signedIn = true;
  vi.mocked(getOwnedTitles).mockResolvedValue({ owned: ['Dune (novel)'] });
  request.mockResolvedValue(
    Response.json(result([row(1, 'Dune (novel)'), row(2, 'Dune Messiah')], 'next')),
  );
  render(<IndexedCatalogView />);
  await screen.findByText('Dune Messiah DEF pending');
  await waitFor(() =>
    expect(getOwnedTitles).toHaveBeenCalledWith(['Dune (novel)', 'Dune Messiah']),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Hide owned' }));
  await waitFor(() => expect(screen.queryByText('Dune (novel) DEF pending')).toBeNull());
  expect(screen.getByText('Dune Messiah DEF pending')).toBeTruthy();
  expect(screen.getByText(/1 owned hidden/)).toBeTruthy();
});

it('offers no Hide owned control to a guest', async () => {
  render(<IndexedCatalogView />);
  await screen.findByText('Dune (novel) DEF pending');
  expect(screen.queryByRole('button', { name: 'Hide owned' })).toBeNull();
  expect(getOwnedTitles).not.toHaveBeenCalled();
});

it('opens on the filters from the address and writes changes back to it', async () => {
  auth.signedIn = true;
  window.history.replaceState(null, '', '/catalog?rarity=legendary');
  render(
    <IndexedCatalogView
      initialState={{
        q: '',
        rarities: ['LEGENDARY'],
        sort: 'name-asc',
        wishlist: false,
        hideOwned: false,
      }}
    />,
  );
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toContain('rarities=LEGENDARY'));
  expect(request.mock.calls.at(-1)?.[0]).toContain('sort=name-asc');
  await waitFor(() => expect(window.location.search).toBe('?rarity=legendary&sort=name-asc'));
  fireEvent.click(screen.getByRole('button', { name: 'Hide owned' }));
  await waitFor(() =>
    expect(window.location.search).toBe('?rarity=legendary&sort=name-asc&hideOwned=1'),
  );
  window.history.replaceState(null, '', '/');
});

it('folds the filter chips behind a Filters button that counts active filters', async () => {
  render(
    <IndexedCatalogView
      initialState={{
        q: '',
        rarities: ['RARE', 'LEGENDARY'],
        sort: 'rarity',
        wishlist: false,
        hideOwned: false,
      }}
    />,
  );
  const toggle = await screen.findByRole('button', { name: /Filters/ });
  expect(toggle.textContent).toContain('2');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(document.getElementById('catalog-filter-row')?.className).toContain('hidden sm:flex');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(document.getElementById('catalog-filter-row')?.className).not.toContain('hidden');
  window.history.replaceState(null, '', '/');
});

it('offers a signed-out visitor a way to sign in for their wishlist, not a retry', async () => {
  vi.mocked(getCatalogue).mockRejectedValue(new Error('Sign in to view your wishlist.'));
  render(<IndexedCatalogView initialState={{ ...parseCatalogUrlState({}), wishlist: true }} />);
  await waitFor(() => expect(getCatalogue).toHaveBeenCalled());
  expect((await screen.findByRole('link', { name: 'Sign in' })).getAttribute('href')).toContain(
    'wishlist',
  );
  expect(screen.queryByText('Retry')).toBeNull();
});
