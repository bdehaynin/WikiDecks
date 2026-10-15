// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CollectionSetsView } from './collection-sets-view';

const mocks = vi.hoisted(() => ({
  claimSetReward: vi.fn(),
  errorMessage: vi.fn((_cause: unknown, fallback: string) => fallback),
  listCollectionSetCards: vi.fn(),
  listCollectionSets: vi.fn(),
  wantCollectionMissingCards: vi.fn(),
  notify: vi.fn(),
  setCoins: vi.fn(),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-1' } }, status: 'authenticated' }),
}));
vi.mock('next/image', () => ({
  default: ({ alt, ...props }: { alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} {...props} />
  ),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...props}>{children}</a>
  ),
}));
vi.mock('@/lib/api-client', () => ({
  claimSetReward: mocks.claimSetReward,
  errorMessage: mocks.errorMessage,
  listCollectionSetCards: mocks.listCollectionSetCards,
  listCollectionSets: mocks.listCollectionSets,
  wantCollectionMissingCards: mocks.wantCollectionMissingCards,
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ setCoins: mocks.setCoins }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listCollectionSets.mockResolvedValue({
    sets: [
      {
        category: 'Science',
        owned: 1,
        total: 3,
        percent: 33,
        complete: false,
        reward: 68,
        claimed: false,
        claimedAt: null,
        rarities: ['COMMON', 'RARE'],
      },
    ],
  });
  mocks.listCollectionSetCards.mockResolvedValue({
    cards: [
      {
        cardId: 'c-1',
        displayTitle: 'Atom',
        imageUrl: null,
        rarity: 'COMMON',
        rarityLabel: 'Common',
        raritySlug: 'common',
        atk: 10,
        def: 10,
        power: 20,
        owned: false,
      },
    ],
    nextCursor: 'next',
  });
  mocks.wantCollectionMissingCards.mockResolvedValue({ added: 2 });
});

afterEach(() => cleanup());

describe('CollectionSetsView bounded browsing', () => {
  it('loads details only when expanded and appends a subsequent page', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Science');
    expect(mocks.listCollectionSetCards).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /View 3 cards/ }));
    await screen.findByText('Atom');
    expect(mocks.listCollectionSetCards).toHaveBeenCalledWith({
      category: 'Science',
      search: '',
      rarity: null,
      cursor: null,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Load more cards' }));
    await waitFor(() => expect(mocks.listCollectionSetCards).toHaveBeenCalledTimes(2));
    expect(mocks.listCollectionSetCards).toHaveBeenLastCalledWith({
      category: 'Science',
      search: '',
      rarity: null,
      cursor: 'next',
    });
  });

  it('adds all missing set cards with one category request, independent of the current page', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Science');

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 to wishlist' }));
    await waitFor(() => expect(mocks.wantCollectionMissingCards).toHaveBeenCalledOnce());
    expect(mocks.wantCollectionMissingCards).toHaveBeenCalledWith('Science');
    expect(mocks.notify).toHaveBeenCalledWith('2 missing cards added to your wishlist.', 'success');
    expect(mocks.listCollectionSetCards).not.toHaveBeenCalled();
  });

  it('applies a typed filter to the expanded set page request', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Science');
    fireEvent.click(screen.getByRole('button', { name: /View 3 cards/ }));
    await screen.findByText('Atom');

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'atom' } });
    await waitFor(() => {
      expect(mocks.listCollectionSetCards).toHaveBeenLastCalledWith({
        category: 'Science',
        search: 'atom',
        rarity: null,
        cursor: null,
      });
    });
    expect(screen.getByRole('heading', { name: 'Science' })).toBeTruthy();
  });
});
