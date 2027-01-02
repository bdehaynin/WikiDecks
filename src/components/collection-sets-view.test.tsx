// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { menuText, pickMenuOption } from './select-menu-testing';

import {
  AlbumFilterChips,
  CollectionSetCard,
  CollectionSetsView,
  CompleteStamp,
} from './collection-sets-view';

const mocks = vi.hoisted(() => ({
  claimSetReward: vi.fn(),
  discoverCard: vi.fn(),
  getCard: vi.fn(),
  errorMessage: vi.fn((_cause: unknown, fallback: string) => fallback),
  listCollectionSetCards: vi.fn(),
  listCollectionSets: vi.fn(),
  wantCollectionMissingCards: vi.fn(),
  unwantWishlistBulk: vi.fn(),
  notify: vi.fn(),
  setCoins: vi.fn(),
  toDisplayCard: vi.fn((card: { displayTitle: string }) => card),
  session: {
    data: { user: { id: 'u-1' } } as { user: { id: string } } | null,
    status: 'authenticated' as 'authenticated' | 'unauthenticated' | 'loading',
  },
}));

vi.mock('next-auth/react', () => ({
  useSession: () => mocks.session,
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
  discoverCard: mocks.discoverCard,
  errorMessage: mocks.errorMessage,
  getCard: mocks.getCard,
  listCollectionSetCards: mocks.listCollectionSetCards,
  listCollectionSets: mocks.listCollectionSets,
  toDisplayCard: mocks.toDisplayCard,
  articleLeads: { list: () => () => undefined, read: vi.fn().mockResolvedValue('') },
  wantCollectionMissingCards: mocks.wantCollectionMissingCards,
  unwantWishlistBulk: mocks.unwantWishlistBulk,
}));
vi.mock('./cards/card-details-modal', () => ({
  CardDetailsModal: ({
    card,
    marketSearchHref,
    onClose,
  }: {
    card: { displayTitle: string };
    marketSearchHref?: string | null;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="Card details">
      {card.displayTitle}
      {marketSearchHref ? <a href={marketSearchHref}>Find on market</a> : null}
      <button type="button" onClick={onClose}>
        Close card details
      </button>
    </div>
  ),
}));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ setCoins: mocks.setCoins }) }));
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mocks.notify }) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.data = { user: { id: 'u-1' } };
  mocks.session.status = 'authenticated';
  mocks.listCollectionSets.mockResolvedValue({
    sets: [
      {
        category: 'Pantheons of the World',
        theme: 'Culture',
        rewardTitle: 'Pantheon Tradition Keeper',
        description:
          'Collect gods, goddesses, and legendary figures from mythic traditions around the world.',
        targetCount: 25,
        difficultyTier: 'Medium',
        owned: 1,
        total: 25,
        available: 3,
        percent: 33,
        complete: false,
        reward: 100,
        claimed: false,
        claimedAt: null,
        rarities: ['COMMON', 'RARE'],
        wishlisted: 0,
      },
      {
        category: 'Living Fossils',
        theme: 'Nature',
        rewardTitle: 'Living Fossil Species Sage',
        description: 'Explore species whose ancient lineages survive in the modern world.',
        targetCount: 50,
        difficultyTier: 'Medium',
        owned: 0,
        total: 50,
        available: 0,
        percent: 0,
        complete: false,
        reward: 150,
        claimed: false,
        claimedAt: null,
        rarities: ['COMMON'],
        wishlisted: 0,
      },
    ],
  });
  mocks.listCollectionSetCards.mockResolvedValue({
    cards: [
      {
        cardId: 'c-1',
        wikiTitle: 'Atom',
        displayTitle: 'Atom',
        imageUrl: null,
        rarity: 'COMMON',
        rarityLabel: 'Common',
        raritySlug: 'common',
        atk: 10,
        def: 10,
        power: 20,
        owned: false,
        playable: true,
      },
      {
        cardId: 'c-2',
        wikiTitle: 'Zinc',
        displayTitle: 'Zinc',
        imageUrl: null,
        rarity: 'RARE',
        rarityLabel: 'Rare',
        raritySlug: 'rare',
        atk: 10,
        def: 10,
        power: 30,
        owned: true,
        playable: true,
      },
    ],
    nextCursor: null,
  });
  mocks.wantCollectionMissingCards.mockResolvedValue({ added: 2 });
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('CollectionSetsView scope', () => {
  it('shows every category by default and only started ones with scope="started"', async () => {
    const { unmount } = render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    expect(screen.getByText('Living Fossils')).toBeTruthy();
    unmount();

    render(<CollectionSetsView scope="started" />);
    await screen.findByText('Pantheons of the World');
    expect(screen.queryByText('Living Fossils')).toBeNull();
  });

  it('sends a player with no started set to the catalog', async () => {
    const all = await mocks.listCollectionSets();
    mocks.listCollectionSets.mockResolvedValue({
      sets: all.sets.map((set: { owned: number }) => ({ ...set, owned: 0 })),
    });
    render(<CollectionSetsView scope="started" />);
    expect(await screen.findByText('No sets started yet')).toBeTruthy();
    const link = screen.getByRole('link', { name: 'Browse the catalog' });
    expect(link.getAttribute('href')).toBe('/catalog');
  });
});

describe('CollectionSetsView filters', () => {
  it('narrows by theme and progress, and keeps the filters in the address', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    expect(screen.getByText('2 sets')).toBeTruthy();

    pickMenuOption('Theme', 'Nature');
    expect(screen.queryByText('Pantheons of the World')).toBeNull();
    expect(screen.getByText('Living Fossils')).toBeTruthy();
    expect(screen.getByText('1 of 2 sets')).toBeTruthy();
    await waitFor(() => expect(window.location.search).toBe('?theme=Nature'));

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    pickMenuOption('Progress', 'In progress');
    expect(screen.getByText('Pantheons of the World')).toBeTruthy();
    expect(screen.queryByText('Living Fossils')).toBeNull();
    await waitFor(() => expect(window.location.search).toBe('?progress=in-progress'));
  });

  it('opens with the filters from a shared address', async () => {
    window.history.replaceState(null, '', '/catalog/sets?size=Medium&sort=name&theme=Nature');
    render(<CollectionSetsView />);
    await screen.findByText('Living Fossils');
    expect(screen.queryByText('Pantheons of the World')).toBeNull();
    expect(menuText('Sort sets')).toBe('Name A to Z');
  });

  it('shows the progress instead of a dead Claim button', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    expect(screen.getByText(/^1 \/ 25 cards/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Claim/ })).toBeNull();
  });

  it('claims a finished set from its window too', async () => {
    const { sets } = await mocks.listCollectionSets();
    mocks.listCollectionSets.mockResolvedValue({
      sets: [{ ...sets[0], owned: 25, percent: 100, complete: true }],
    });
    mocks.claimSetReward.mockResolvedValue({ coins: 600, reward: 100, rewardTitle: 'Keeper' });
    render(<CollectionSetsView />);
    fireEvent.click(await screen.findByRole('button', { name: /Pantheons of the World: view/ }));
    const popup = await screen.findByRole('dialog');
    fireEvent.click(within(popup).getByRole('button', { name: 'Claim 100' }));
    await waitFor(() => expect(mocks.setCoins).toHaveBeenCalledWith(600));
    expect(mocks.claimSetReward).toHaveBeenCalledWith('Pantheons of the World');
  });
});

describe('CollectionSetsView for visitors', () => {
  beforeEach(() => {
    mocks.session.data = null;
    mocks.session.status = 'unauthenticated';
  });

  it('lists every collection without progress, claims or wishlist buttons', async () => {
    render(<CollectionSetsView scope="all" />);
    await screen.findByText('Pantheons of the World');
    expect(mocks.listCollectionSets).toHaveBeenCalled();
    expect(screen.getByText('Sign in to track your progress and claim set rewards.')).toBeTruthy();
    expect(screen.getByText('View 25 cards')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Wishlist/ })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Progress' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Theme' })).toBeTruthy();
  });

  it('opens a card that exists, and never creates one', async () => {
    mocks.getCard.mockResolvedValue({ card: { displayTitle: 'The Atom' } });
    render(<CollectionSetsView scope="all" />);
    fireEvent.click(await screen.findByRole('button', { name: /Pantheons of the World: view/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Pantheons of the World' });
    await within(dialog).findByRole('button', { name: /Atom/ });
    expect(within(dialog).queryByText('Missing')).toBeNull();
    expect(within(dialog).queryByRole('group', { name: 'Show cards' })).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: /Atom/ }));
    const details = await screen.findByRole('dialog', { name: 'Card details' });
    expect(details.textContent).toContain('The Atom');
    expect(within(details).queryByRole('link', { name: 'Find on market' })).toBeNull();
    expect(mocks.getCard).toHaveBeenCalledWith('c-1');
    expect(mocks.discoverCard).not.toHaveBeenCalled();
  });

  it('offers sign-in for an article that has no card yet', async () => {
    mocks.listCollectionSetCards.mockResolvedValue({
      cards: [
        {
          cardId: 'wiki-page-9',
          wikiTitle: 'Quark',
          displayTitle: 'Quark',
          imageUrl: null,
          customImageUrl: null,
          rarity: null,
          rarityLabel: null,
          atk: null,
          def: null,
          owned: false,
          playable: false,
        },
      ],
      nextCursor: null,
    });
    render(<CollectionSetsView scope="all" />);
    fireEvent.click(await screen.findByRole('button', { name: /Pantheons of the World: view/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Quark/ }));
    expect(
      await screen.findByText('Sign in to load the full card and add it to your wishlist.'),
    ).toBeTruthy();
    expect(mocks.getCard).not.toHaveBeenCalled();
    expect(mocks.discoverCard).not.toHaveBeenCalled();
  });

  it('still asks visitors to sign in on their own Collection sets', async () => {
    render(<CollectionSetsView scope="started" />);
    expect(await screen.findByText('Sign in to see collection sets')).toBeTruthy();
    expect(mocks.listCollectionSets).not.toHaveBeenCalled();
  });
});

describe('CollectionSetsView popup checklist', () => {
  it('opens a popup with the sorted card list: owned first, then rarity, then name', async () => {
    mocks.discoverCard.mockResolvedValue({ card: { displayTitle: 'Atom' }, created: false });
    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    expect(mocks.listCollectionSetCards).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Pantheons of the World/ }));
    await screen.findByRole('dialog', { name: 'Pantheons of the World' });
    expect(mocks.listCollectionSetCards).toHaveBeenCalledWith({
      category: 'Pantheons of the World',
      search: '',
      rarity: null,
      cursor: null,
    });

    const dialog = screen.getByRole('dialog', { name: 'Pantheons of the World' });
    expect(
      within(dialog).getByText(
        'Collect gods, goddesses, and legendary figures from mythic traditions around the world.',
      ),
    ).toBeTruthy();
    const items = await within(dialog).findAllByRole('listitem');
    // Zinc is owned (sorts first); Atom is unowned (sorts after).
    expect(items[0]?.textContent).toContain('Zinc');
    expect(items[0]?.textContent).toContain('Owned');
    expect(items[1]?.textContent).toContain('Atom');
    expect(within(items[1]!).getByRole('button', { name: 'View details for Atom' })).toBeTruthy();
    expect(within(dialog).queryByText(/power|Load card/i)).toBeNull();

    fireEvent.click(within(items[1]!).getByRole('button', { name: 'View details for Atom' }));
    const details = await screen.findByRole('dialog', { name: 'Card details' });
    expect(within(details).getByRole('link', { name: 'Find on market' }).getAttribute('href')).toBe(
      '/auctions?q=Atom',
    );

    fireEvent.click(within(details).getByRole('button', { name: 'Close card details' }));
    fireEvent.click(within(items[0]!).getByRole('button', { name: 'View details for Zinc' }));
    const ownedDetails = await screen.findByRole('dialog', { name: 'Card details' });
    expect(within(ownedDetails).queryByRole('link', { name: 'Find on market' })).toBeNull();
  });

  it('puts a missing card that is at auction before the other missing ones, and says so', async () => {
    const card = (title: string, rarity: string, extra = {}) => ({
      cardId: title,
      wikiTitle: title,
      displayTitle: title,
      imageUrl: null,
      rarity,
      rarityLabel: rarity,
      raritySlug: rarity.toLowerCase(),
      atk: 10,
      def: 10,
      power: 20,
      owned: false,
      playable: true,
      ...extra,
    });
    mocks.listCollectionSetCards.mockResolvedValueOnce({
      cards: [
        card('Atom', 'RARE'),
        card('Argon', 'COMMON', { friendHas: true }),
        card('Boron', 'COMMON', { atAuction: true }),
        card('Zinc', 'COMMON', { owned: true }),
      ],
      nextCursor: null,
    });
    render(<CollectionSetsView />);
    fireEvent.click(await screen.findByRole('button', { name: /Pantheons of the World/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Pantheons of the World' });
    const items = await within(dialog).findAllByRole('listitem');
    expect(items.map((item) => /Atom|Argon|Boron|Zinc/.exec(item.textContent ?? '')?.[0])).toEqual([
      'Zinc',
      'Argon',
      'Boron',
      'Atom',
    ]);
    expect(items[1]!.textContent).toContain('Friend has it');
    expect(within(items[2]!).getByText('At auction')).toBeTruthy();
    expect(within(items[3]!).getByText('Missing')).toBeTruthy();
  });

  it('keeps other unloaded cards clickable while one Wikipedia card is loading', async () => {
    let resolveAtom!: (value: { card: { displayTitle: string }; created: boolean }) => void;
    let resolveZinc!: (value: { card: { displayTitle: string }; created: boolean }) => void;
    mocks.listCollectionSetCards.mockResolvedValueOnce({
      cards: ['Atom', 'Zinc'].map((title, index) => ({
        cardId: `wiki-page-${index}`,
        wikiTitle: title,
        displayTitle: title,
        imageUrl: null,
        rarity: null,
        rarityLabel: null,
        raritySlug: '',
        atk: 0,
        def: 0,
        power: 0,
        owned: false,
        playable: false,
      })),
      nextCursor: null,
    });
    mocks.discoverCard.mockImplementation(
      (title: string) =>
        new Promise((resolve) => {
          if (title === 'Atom') resolveAtom = resolve;
          else resolveZinc = resolve;
        }),
    );

    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    fireEvent.click(screen.getByRole('button', { name: /Pantheons of the World/ }));
    const atom = await screen.findByRole('button', { name: 'View details for Atom' });
    const zinc = screen.getByRole('button', { name: 'View details for Zinc' });

    fireEvent.click(atom);
    await waitFor(() => expect(mocks.discoverCard).toHaveBeenCalledWith('Atom'));
    expect(screen.getByRole('status', { name: 'Opening Atom' })).toBeTruthy();
    fireEvent.click(zinc);
    await waitFor(() => expect(mocks.discoverCard).toHaveBeenCalledWith('Zinc'));
    expect(screen.getByRole('status', { name: 'Opening Zinc' })).toBeTruthy();

    resolveAtom({ card: { displayTitle: 'Atom' }, created: true });
    resolveZinc({ card: { displayTitle: 'Zinc' }, created: true });
  });

  it('keeps the filter chosen while a card was being fetched from Wikipedia', async () => {
    const page = (title: string) => ({
      cards: [
        {
          cardId: `wiki-page-${title}`,
          wikiTitle: title,
          displayTitle: title,
          imageUrl: null,
          rarity: null,
          rarityLabel: null,
          raritySlug: '',
          atk: 0,
          def: 0,
          power: 0,
          owned: false,
          playable: false,
        },
      ],
      nextCursor: null,
    });
    mocks.listCollectionSetCards.mockImplementation(({ search }: { search: string }) =>
      // The filtered read is still on its way when the card arrives.
      search && mocks.listCollectionSetCards.mock.calls.length === 2
        ? new Promise(() => undefined)
        : Promise.resolve(page(search ? 'Zinc' : 'Atom')),
    );
    let arrive!: (value: unknown) => void;
    mocks.discoverCard.mockImplementation(() => new Promise((resolve) => (arrive = resolve)));
    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    fireEvent.click(screen.getByRole('button', { name: /Pantheons of the World/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'View details for Atom' }));
    fireEvent.change(screen.getByLabelText('Search this set'), { target: { value: 'zinc' } });
    await waitFor(() => expect(mocks.listCollectionSetCards).toHaveBeenCalledTimes(2));
    arrive({ card: { displayTitle: 'Atom' }, created: true });

    expect(await screen.findByRole('button', { name: 'View details for Zinc' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View details for Atom' })).toBeNull();
  });

  it('puts the selected collection in the URL and opens it from a shared URL', async () => {
    const url = new URL(window.location.href);
    url.pathname = '/catalog/sets';
    url.search = '';
    window.history.replaceState(null, '', url);

    const { unmount } = render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    fireEvent.click(screen.getByRole('button', { name: /Living Fossils/ }));
    await screen.findByRole('dialog', { name: 'Living Fossils' });
    expect(new URL(window.location.href).searchParams.get('category')).toBe('Living Fossils');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(new URL(window.location.href).searchParams.has('category')).toBe(false);
    unmount();

    const sharedUrl = new URL(window.location.href);
    sharedUrl.searchParams.set('category', 'Living Fossils');
    window.history.replaceState(null, '', sharedUrl);
    render(<CollectionSetsView />);
    await screen.findByRole('dialog', { name: 'Living Fossils' });
  });

  it('shows unloaded members as clickable placeholders and persists them on demand', async () => {
    mocks.listCollectionSetCards.mockResolvedValueOnce({
      cards: [
        {
          cardId: 'wiki-page-123',
          wikiTitle: 'New Wikipedia Topic',
          displayTitle: 'New Wikipedia Topic',
          imageUrl: null,
          rarity: null,
          rarityLabel: null,
          raritySlug: '',
          atk: 0,
          def: 0,
          power: 0,
          owned: false,
          playable: false,
        },
      ],
      nextCursor: null,
    });
    mocks.discoverCard.mockResolvedValue({
      card: { displayTitle: 'New Wikipedia Topic' },
      created: true,
    });

    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    fireEvent.click(screen.getByRole('button', { name: /Pantheons of the World/ }));
    const loadButton = await screen.findByRole('button', {
      name: 'View details for New Wikipedia Topic',
    });
    expect(screen.queryByText('Load card')).toBeNull();
    expect(screen.queryByText(/Not playable yet/)).toBeNull();

    fireEvent.click(loadButton);
    await waitFor(() => expect(mocks.discoverCard).toHaveBeenCalledWith('New Wikipedia Topic'));
    expect(await screen.findByRole('dialog', { name: 'Card details' })).toBeTruthy();
    expect(mocks.listCollectionSetCards).toHaveBeenCalledTimes(2);
  });

  it('adds all missing set cards with one category request, independent of the popup', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');

    expect(screen.getByText('Title reward: Pantheon Tradition Keeper')).toBeTruthy();
    expect(screen.queryByText(/currently playable/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Wishlist 24 missing' }));
    await waitFor(() => expect(mocks.wantCollectionMissingCards).toHaveBeenCalledOnce());
    expect(mocks.wantCollectionMissingCards).toHaveBeenCalledWith('Pantheons of the World');
    expect(mocks.notify).toHaveBeenCalledWith(
      '2 missing cards added to your wishlist.',
      'success',
      {
        label: 'View wishlist',
        href: '/collection/wishlist',
      },
    );
    expect(mocks.listCollectionSetCards).not.toHaveBeenCalled();
    // The added cards can be taken off again from the same row.
    mocks.unwantWishlistBulk.mockResolvedValue({ removed: 2 });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove 2 from wishlist' }));
    await waitFor(() =>
      expect(mocks.unwantWishlistBulk).toHaveBeenCalledWith({ category: 'Pantheons of the World' }),
    );
    expect(mocks.notify).toHaveBeenCalledWith('2 cards removed from your wishlist.', 'success');
    expect(screen.queryByRole('button', { name: /from wishlist/ })).toBeNull();
  });

  it('asks in a WikiDecks dialog before wishlisting a large set', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    mocks.listCollectionSets.mockResolvedValueOnce({
      sets: [
        {
          category: 'Pantheons of the World',
          description: '',
          rewardTitle: '',
          targetCount: 0,
          difficultyTier: 'Medium',
          owned: 0,
          total: 80,
          percent: 0,
          complete: false,
          reward: 100,
          claimed: false,
          claimedAt: null,
          rarities: ['COMMON'],
          wishlisted: 0,
        },
      ],
    });
    mocks.wantCollectionMissingCards.mockResolvedValue({ added: 80 });
    render(<CollectionSetsView />);
    fireEvent.click(await screen.findByRole('button', { name: 'Wishlist 80 missing' }));
    expect(mocks.wantCollectionMissingCards).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Add 80 cards' }));
    await waitFor(() => expect(mocks.wantCollectionMissingCards).toHaveBeenCalledOnce());
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('writes big set counts with thousands separators', async () => {
    mocks.listCollectionSets.mockResolvedValueOnce({
      sets: [
        {
          category: 'Pantheons of the World',
          description: '',
          rewardTitle: '',
          targetCount: 0,
          difficultyTier: 'Hard',
          owned: 1,
          total: 1241,
          percent: 0,
          complete: false,
          reward: 100,
          claimed: false,
          claimedAt: null,
          rarities: ['COMMON'],
          wishlisted: 0,
        },
      ],
    });
    mocks.wantCollectionMissingCards.mockResolvedValue({ added: 1240 });
    render(<CollectionSetsView />);

    expect(await screen.findByText('1 / 1,241 cards · <1%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Wishlist 1,240 missing' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add 1,240 cards' }));
    await waitFor(() =>
      expect(mocks.notify).toHaveBeenCalledWith(
        '1,240 missing cards added to your wishlist.',
        'success',
        { label: 'View wishlist', href: '/collection/wishlist' },
      ),
    );
  });

  it('applies a typed filter to the popup card request', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    fireEvent.click(screen.getByRole('button', { name: /Pantheons of the World/ }));
    await screen.findByRole('dialog', { name: 'Pantheons of the World' });

    fireEvent.change(screen.getByRole('searchbox', { name: /search this set/i }), {
      target: { value: 'atom' },
    });
    await waitFor(() => {
      expect(mocks.listCollectionSetCards).toHaveBeenLastCalledWith({
        category: 'Pantheons of the World',
        search: 'atom',
        rarity: null,
        cursor: null,
      });
    });
  });

  it('searches a set once per pause, not once per letter', async () => {
    render(<CollectionSetsView />);
    fireEvent.click(
      await screen.findByRole('button', { name: /^Pantheons of the World: view 1 of 25 cards/ }),
    );
    await waitFor(() => expect(mocks.listCollectionSetCards).toHaveBeenCalledOnce());
    const field = screen.getByRole('searchbox', { name: 'Search this set' });
    for (const typed of ['a', 'at', 'ato', 'atom']) {
      fireEvent.change(field, { target: { value: typed } });
    }
    await waitFor(() => expect(mocks.listCollectionSetCards).toHaveBeenCalledTimes(2));
    expect(mocks.listCollectionSetCards).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'atom' }),
    );
  });

  it('folds the set menus behind a Filters button on phones', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');

    const toggle = screen.getByRole('button', { name: 'Filters' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const menus = document.getElementById('set-filter-menus');
    expect(menus?.className).toContain('max-sm:hidden');
    expect(screen.getByRole('combobox', { name: 'Sort sets' }).parentElement?.className).toContain(
      'col-span-2',
    );

    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Hide' }).getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById('set-filter-menus')?.className).not.toContain('max-sm:hidden');
  });

  it('opens a set tapped the very moment the list appears', async () => {
    const observer = new MutationObserver(() => {
      const row = screen.queryByRole('button', { name: /Pantheons of the World/ });
      if (!row) return;
      observer.disconnect();
      row.click();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    render(<CollectionSetsView />);
    expect(await screen.findByRole('dialog', { name: 'Pantheons of the World' })).toBeTruthy();
  });

  it('closes the popup', async () => {
    render(<CollectionSetsView />);
    await screen.findByText('Pantheons of the World');
    fireEvent.click(screen.getByRole('button', { name: /Pantheons of the World/ }));
    await screen.findByRole('dialog', { name: 'Pantheons of the World' });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Pantheons of the World' })).toBeNull();
  });
});

describe('CollectionSetCard', () => {
  it('renders a full catalog face and opens a playable card too', async () => {
    const onSelect = vi.fn();
    render(
      <CollectionSetCard
        card={{
          cardId: 'card-1',
          wikiTitle: 'Atom',
          displayTitle: 'Atom',
          imageUrl: null,
          rarity: 'RARE',
          rarityLabel: 'Rare',
          atk: 120,
          def: 230,
          power: 375,
          snippet: 'A building block of matter.',
          owned: false,
          playable: true,
        }}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByText('A building block of matter.')).toBeTruthy();
    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.getByText('230')).toBeTruthy();
    expect(screen.queryByText('375')).toBeNull();
    expect(screen.getByText('Missing')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View details for Atom' }));
    expect(onSelect).toHaveBeenCalledOnce();
  });
});

describe('album controls', () => {
  it('switches between all, missing and owned slots', () => {
    const onChange = vi.fn();
    render(
      <AlbumFilterChips
        value="all"
        counts={{ all: 5, missing: 3, owned: 2 }}
        onChange={onChange}
      />,
    );
    const group = screen.getByRole('group', { name: 'Show cards' });
    expect(
      within(group).getByRole('button', { name: 'All (5)' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(within(group).getByRole('button', { name: 'Missing (3)' }));
    expect(onChange).toHaveBeenCalledWith('missing');
  });

  it('stamps a finished set', () => {
    render(<CompleteStamp claimed={false} />);
    expect(screen.getByText('Complete')).toBeTruthy();
  });
});
