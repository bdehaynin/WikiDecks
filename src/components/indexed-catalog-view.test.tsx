// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IndexedCatalogView } from './indexed-catalog-view';
const auth = vi.hoisted(() => ({ signedIn: false }));
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: auth.signedIn ? { user: { id: 'viewer' } } : null }),
}));
vi.mock('@/lib/use-debounced-value', () => ({ useDebouncedValue: (value: string) => value }));
vi.mock('@/lib/api-client', () => ({
  discoverCard: vi.fn(),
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
import { discoverCard, toDisplayCard } from '@/lib/api-client';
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
  vi.stubGlobal('fetch', request);
  request.mockResolvedValue(Response.json(result([row(1, 'Dune (novel)')], 'next')));
});
it('hydrates a signed-in selection once and reuses the loaded card', async () => {
  auth.signedIn = true;
  vi.mocked(discoverCard).mockResolvedValue({ card: { id: 'created' } } as never);
  vi.mocked(toDisplayCard).mockReturnValue({ displayTitle: 'Dune (novel)' } as never);
  render(<IndexedCatalogView onCreatedCards={vi.fn()} />);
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
  render(<IndexedCatalogView onCreatedCards={vi.fn()} />);
  expect(await screen.findByText('Dune (novel) DEF pending')).toBeTruthy();
  request.mockResolvedValueOnce(Response.json(result([row(2, 'Dune Messiah')])));
  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  expect(await screen.findByText('Dune Messiah DEF pending')).toBeTruthy();
  expect(request.mock.calls[1]?.[0]).toContain('cursor=next');
  expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
});
it('never writes a new card for a guest and provides an accessible article preview', async () => {
  render(<IndexedCatalogView onCreatedCards={vi.fn()} />);
  fireEvent.click(await screen.findByText('Dune (novel) DEF pending'));
  expect(screen.getByRole('dialog', { name: 'Dune (novel)' })).toBeTruthy();
  expect(
    screen.getByRole('link', { name: /View article on Wikipedia/ }).getAttribute('href'),
  ).toContain('Dune_(novel)');
  expect(discoverCard).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('resets paging and chooses indexed name search after changing a title query', async () => {
  render(<IndexedCatalogView onCreatedCards={vi.fn()} />);
  await screen.findByText('Dune (novel) DEF pending');
  request.mockImplementation(() => Promise.resolve(Response.json(result([row(3, 'Alpha')]))));
  fireEvent.change(screen.getByRole('combobox', { name: 'Sort full catalog' }), {
    target: { value: 'atk-desc' },
  });
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toContain('sort=atk-desc'));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Alpha' } });
  await waitFor(() => expect(request.mock.calls.at(-1)?.[0]).toContain('sort=name-asc'));
  expect(request.mock.calls.at(-1)?.[0]).not.toContain('cursor=');
});
