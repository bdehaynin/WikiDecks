// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
      {
        category: 'Unstarted Topic',
        owned: 0,
        total: 5,
        percent: 0,
        complete: false,
        reward: 80,
        claimed: false,
        claimedAt: null,
        rarities: ['COMMON'],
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
      {
        cardId: 'c-2',
        displayTitle: 'Zinc',
        imageUrl: null,
        rarity: 'RARE',
        rarityLabel: 'Rare',
        raritySlug: 'rare',
        atk: 10,
        def: 10,
        power: 30,
        owned: true,
      },
    ],
    nextCursor: null,
  });
  mocks.wantCollectionMissingCards.mockResolvedValue({ added: 2 });
});

afterEach(() => cleanup());

describe('CollectionSetsView scope', () => {
  it('shows every category by default and only started ones with scope="started"', async () => {
    const { unmount } = render(<CollectionSetsView />);
    await screen.findByText('Science');
    expect(screen.getByText('Unstarted Topic')).toBeTruthy();
    unmount();

    render(<CollectionSetsView scope="started" />);
    await screen.findByText('Science');
    expect(screen.queryByText('Unstarted Topic')).toBeNull();
  });
});

describe('CollectionSetsView popup checklist', () => {
  it('opens a popup with the sorted card list: owned first, then rarity, then name', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Science');
    expect(mocks.listCollectionSetCards).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Science/ }));
    await screen.findByRole('dialog', { name: 'Science' });
    expect(mocks.listCollectionSetCards).toHaveBeenCalledWith({
      category: 'Science',
      search: '',
      rarity: null,
      cursor: null,
    });

    const dialog = screen.getByRole('dialog', { name: 'Science' });
    const items = await within(dialog).findAllByRole('listitem');
    // Zinc is owned (sorts first); Atom is unowned (sorts after).
    expect(items[0]?.textContent).toContain('Zinc');
    expect(items[0]?.textContent).toContain('Owned');
    expect(items[1]?.textContent).toContain('Atom');
    expect(items[1]?.textContent).toContain('Missing');
  });

  it('adds all missing set cards with one category request, independent of the popup', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Science');

    fireEvent.click(screen.getByRole('button', { name: 'Add 2 to wishlist' }));
    await waitFor(() => expect(mocks.wantCollectionMissingCards).toHaveBeenCalledOnce());
    expect(mocks.wantCollectionMissingCards).toHaveBeenCalledWith('Science');
    expect(mocks.notify).toHaveBeenCalledWith('2 missing cards added to your wishlist.', 'success');
    expect(mocks.listCollectionSetCards).not.toHaveBeenCalled();
  });

  it('applies a typed filter to the popup card request', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Science');
    fireEvent.click(screen.getByRole('button', { name: /Science/ }));
    await screen.findByRole('dialog', { name: 'Science' });

    fireEvent.change(screen.getByRole('searchbox', { name: /search this collection/i }), {
      target: { value: 'atom' },
    });
    await waitFor(() => {
      expect(mocks.listCollectionSetCards).toHaveBeenLastCalledWith({
        category: 'Science',
        search: 'atom',
        rarity: null,
        cursor: null,
      });
    });
  });

  it('closes the popup', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Science');
    fireEvent.click(screen.getByRole('button', { name: /Science/ }));
    await screen.findByRole('dialog', { name: 'Science' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Science' })).toBeNull();
  });
});
