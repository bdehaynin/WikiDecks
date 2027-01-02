// @vitest-environment jsdom
/**
 * components/marketplace-view.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the auction house tabs: Market, My bids and My
 * listings are top-level tabs, and the market toolbar carries no "My
 * listings" checkbox anymore (the tab owns that slice).
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { listedCopy, MarketplaceView } from './marketplace-view';
import { PLAYER_AUCTION_SALE_EVENT } from './player-provider';

vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'u-me', username: 'Me' } }, status: 'authenticated' }),
}));

import type * as PlayerModule from './player-provider';

const wallet = vi.hoisted(() => ({ coins: null as number | null }));
vi.mock('./player-provider', async (importOriginal) => {
  const real = await importOriginal<typeof PlayerModule>();
  return { ...real, usePlayer: () => ({ ...real.usePlayer(), coins: wallet.coins }) };
});

const asked = vi.hoisted(() => ({ address: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/auctions',
  useSearchParams: () => new URLSearchParams(asked.address),
}));

const mockedNotify = vi.fn();
vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: mockedNotify }) }));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

import type * as CardDetailsModule from './cards/card-details-modal';

// The inspector has its own tests; here it only needs to open.
vi.mock('./cards/card-details-modal', async (importOriginal) => ({
  ...(await importOriginal<typeof CardDetailsModule>()),
  CardDetailsModal: ({ card }: { card: { displayTitle: string } }) => (
    <div role="dialog" aria-label={`Details: ${card.displayTitle}`} />
  ),
}));

vi.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly body: unknown,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    answerLost: () => false,
    errorMessage: (cause: unknown, fallback: string) =>
      cause instanceof Error ? cause.message : fallback,
    cancelAuction: vi.fn(),
    createAuction: vi.fn(),
    getAverageSalePrice: vi.fn().mockResolvedValue({ cardId: 'card-1', count: 0, average: 0 }),
    getAuctionBids: vi.fn().mockResolvedValue({ auctionId: 'a1', bids: [] }),
    articleLeads: { list: () => () => undefined, read: vi.fn().mockResolvedValue('') },
    toDisplayCardFromAuctionCard: (card: Record<string, unknown>) => ({
      ...card,
      categories: [],
      pageUrl: '',
      isFavorite: false,
      acquiredAt: null,
      degraded: [],
    }),
    getCatalogue: vi.fn(async () => ({
      cards: [
        {
          id: 'c-ada',
          displayTitle: 'Ada Lovelace',
          rarity: 'RARE',
          imageUrl: null,
          isSensitive: false,
        },
      ],
    })),
    listWishlist: vi.fn(async () => ({ cards: [] })),
    getCollection: vi.fn(),
    getMarketHistory: vi.fn(),
    getMarketStats: vi.fn(),
    getMyBids: vi.fn(),
    getLotStanding: vi.fn(),
    listAuctions: vi.fn(),
    placeAuctionBid: vi.fn(),
    settleAuctions: vi.fn(),
  };
});

import {
  getCollection,
  ApiError,
  createAuction,
  getLotStanding,
  getMarketHistory,
  getMarketStats,
  getMyBids,
  listAuctions,
  placeAuctionBid,
  settleAuctions,
} from '@/lib/api-client';

const mockedBids = vi.mocked(getMyBids);

const mockedSettle = vi.mocked(settleAuctions);
const mockedList = vi.mocked(listAuctions);
const mockedCollection = vi.mocked(getCollection);
const mockedCreate = vi.mocked(createAuction);
const mockedHistory = vi.mocked(getMarketHistory);
const mockedStats = vi.mocked(getMarketStats);

function collectionCard(userCardId: string, title: string) {
  return {
    userCardId,
    id: `card-${userCardId}`,
    wikiTitle: title,
    displayTitle: title,
    snippet: `${title} snippet.`,
    imageUrl: null,
    rarity: 'RARE',
    rarityLabel: 'Rare',
    raritySlug: 'rare',
    atk: 80,
    def: 127,
    power: 232,
    pageviews: 12_400,
    categories: ['Science'],
    pageUrl: `https://en.wikipedia.org/wiki/${title}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    tags: [],
    inAuction: false,
    variant: { isFullArt: false, isShiny: false },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  wallet.coins = null;
  window.localStorage.clear();
  mockedSettle.mockResolvedValue({ settled: [], count: 0 });
  mockedList.mockResolvedValue({ auctions: [] });
  mockedHistory.mockResolvedValue({
    cardId: null,
    windowDays: 30,
    stats: { count: 0, avgSold: 0, minSold: 0, maxSold: 0 },
    points: [],
  });
  mockedStats.mockResolvedValue({
    summary: {
      activeListings: 0,
      endingSoon: 0,
      countByRarity: {},
      floorByRarity: {},
    },
    detail: {
      windowDays: 30,
      salesCount: 0,
      byRarity: {},
      recentSales: [],
    },
  } as never);
  // The tab counts load as soon as the player is signed in.
  mockedBids.mockResolvedValue({
    active: [],
    history: [],
    activeCount: 0,
    historyCount: 0,
    wonCount: 0,
    activeCursor: null,
    historyCursor: null,
  } as never);
});

afterEach(() => {
  asked.address = '';
  cleanup();
});

describe('MarketplaceView tabs', () => {
  it('starts with the request that the page asks for early', async () => {
    render(<MarketplaceView />);
    await waitFor(() => expect(mockedList).toHaveBeenCalled());
    // Anything more in the query (a null filter aside) would make another address.
    const asked = Object.entries(mockedList.mock.calls[0]![0]!).filter(([, value]) => value);
    expect(Object.fromEntries(asked)).toEqual({ sort: 'ending', limit: 60 });
  });

  it('uses a search query passed from the auction-house URL', async () => {
    render(<MarketplaceView initialSearch="Ada Lovelace" />);

    expect(
      (screen.getByRole('searchbox', { name: 'Search auctions' }) as HTMLInputElement).value,
    ).toBe('Ada Lovelace');
    await waitFor(() =>
      expect(mockedList).toHaveBeenCalledWith(expect.objectContaining({ q: 'Ada Lovelace' })),
    );
  });

  it("shows the lots on the player's wishlist, and goes back to all of them", async () => {
    vi.mocked(listAuctions).mockResolvedValue({ auctions: [], hasMore: false } as never);
    render(<MarketplaceView />);
    await screen.findByText('No auctions right now');
    fireEvent.click(screen.getByRole('combobox', { name: /Sort auctions/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'On my wishlist' }));
    expect(await screen.findByText('Nothing from your wishlist')).toBeTruthy();
    expect(mockedList).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'wished' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('No auctions right now')).toBeTruthy();
  });

  it('offers to wish for a card that nobody is selling', async () => {
    vi.mocked(listAuctions).mockResolvedValue({ auctions: [], hasMore: false } as never);
    render(<MarketplaceView initialSearch="Ada Lovelace" />);
    expect(await screen.findByText('Not at auction right now')).toBeTruthy();
    expect(
      await screen.findByRole('button', { name: 'Add Ada Lovelace to your wishlist' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('No auctions right now')).toBeTruthy();
  });

  it('asks to close lots only when the board says some are due', async () => {
    const { unmount } = render(<MarketplaceView />);
    await waitFor(() => expect(mockedList).toHaveBeenCalled());
    await screen.findByRole('tab', { name: 'Market' });
    expect(mockedSettle).not.toHaveBeenCalled();
    unmount();
    mockedList.mockResolvedValue({ auctions: [], lotsDue: true });
    render(<MarketplaceView />);
    await waitFor(() => expect(mockedSettle).toHaveBeenCalledTimes(1));
  });

  it('renders the five section tabs with live counts', async () => {
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    expect(screen.getByRole('tab', { name: /my listings \(0\/5\)/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /my bids \(0\)/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /won \(0\)/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /history \(0\)/i })).toBeTruthy();
  });

  it('calls a copy "up for auction" only while its lot is open', () => {
    const lot = { isSeller: true, userCardId: 'copy-1' };
    expect(listedCopy({ ...lot, status: 'ACTIVE' })).toMatchObject({ inAuction: true });
    expect(listedCopy({ ...lot, status: 'EXPIRED' })).toBeNull();
    expect(listedCopy({ ...lot, status: 'COMPLETED' })).toBeNull();
    expect(listedCopy({ ...lot, isSeller: false, status: 'ACTIVE' })).toBeNull();
  });

  it('drops the redundant listings checkbox from the toolbar', async () => {
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    expect(screen.queryByRole('checkbox', { name: /my listings/i })).toBeNull();
    // Sort and rarity chips stay.
    expect(screen.getByLabelText(/sort auctions/i)).toBeTruthy();
  });

  it('switches sections through the tabs', async () => {
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    fireEvent.click(screen.getByRole('tab', { name: /my listings/i }));
    expect(screen.getByRole('tab', { name: /my listings/i }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('folds the 30-day market overview into a line that opens on click, free for all', async () => {
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    const toggle = screen.getByRole('button', { name: /market activity · last 30 days/i });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(mockedStats).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(mockedStats).toHaveBeenCalledWith(true));
    expect(screen.queryByText(/active listings/i)).toBeNull();
    expect(screen.queryByRole('link', { name: /upgrade to pro/i })).toBeNull();
  });
});

describe('MarketplaceView bid sections', () => {
  function bid(overrides: Record<string, unknown> = {}) {
    return {
      auctionId: 'auction-1',
      status: 'ACTIVE',
      startingBid: 10,
      buyoutPrice: null,
      currentBid: 40,
      highestBidderId: 'u-me',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      bidsCount: 2,
      myBid: 40,
      winning: true,
      seller: { id: 'u-seller', username: 'Seller' },
      card: {
        id: 'card-1',
        wikiTitle: 'Ada Lovelace',
        displayTitle: 'Ada Lovelace',
        snippet: 'Pioneer of computing.',
        imageUrl: null,
        pageUrl: null,
        rarity: 'RARE',
        rarityLabel: 'Rare',
        atk: 80,
        def: 127,
        power: 232,
        pageviews: 12_400,
        categories: ['Computing'],
        isSensitive: false,
      },
      ...overrides,
    };
  }

  function dashboard() {
    return {
      active: [bid()],
      history: [
        bid({ auctionId: 'auction-won', status: 'COMPLETED', currentBid: 140, myBid: 140 }),
        bid({
          auctionId: 'auction-lost',
          status: 'EXPIRED',
          currentBid: 0,
          myBid: 5,
          winning: false,
        }),
      ],
      activeCount: 1,
      historyCount: 2,
      wonCount: 1,
      activeCursor: null,
      historyCursor: null,
    };
  }

  it('shows live bids as full cards with no header and no refresh button', async () => {
    mockedBids.mockResolvedValue(dashboard() as never);
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    // The counts are on the tabs before the player opens one.
    fireEvent.click(await screen.findByRole('tab', { name: /my bids \(1\)/i }));
    await screen.findByText(/top bidder/i);

    // Full faces, not text rows; the section stays current without controls.
    expect(screen.queryByRole('heading', { name: /your bids/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^refresh$/i })).toBeNull();
    expect(screen.getByText(/top bidder/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /bid again/i })).toBeNull();
    expect(mockedBids).toHaveBeenCalledTimes(1);
    // Counts land on the tabs once loaded.
    expect(screen.getByRole('tab', { name: /my bids \(1\)/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /won \(1\)/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /history \(2\)/i })).toBeTruthy();
  });

  it('reads the bids again on a later visit, so an outbid player sees it', async () => {
    mockedBids.mockResolvedValue(dashboard() as never);
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('tab', { name: /my bids \(1\)/i }));
    await screen.findByText(/top bidder/i);
    fireEvent.click(screen.getByRole('tab', { name: 'Market' }));

    mockedBids.mockResolvedValue({ ...dashboard(), active: [bid({ winning: false })] } as never);
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    fireEvent.click(screen.getByRole('tab', { name: /my bids/i }));
    await screen.findByText(/outbid/i);
    later.mockRestore();
    expect(screen.queryByText(/top bidder/i)).toBeNull();
  });

  it.each(['Market', 'My listings'])(
    'reads the lots again when the player comes back to an open %s tab later',
    async (name) => {
      render(<MarketplaceView />);
      fireEvent.click(await screen.findByRole('tab', { name: new RegExp(`^${name}`) }));
      const market = () => mockedList.mock.calls.filter(([query]) => !query?.mine).length;
      const mine = () => mockedList.mock.calls.filter(([query]) => query?.mine).length;
      await waitFor(() => expect(market() * mine()).toBeGreaterThan(0));
      await act(async () => {});

      const before = [market(), mine()] as const;
      await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
      expect([market(), mine()]).toEqual(before);

      const later = Date.now() + 60 * 60_000;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
      await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
      clock.mockRestore();
      expect(market()).toBe(before[0] + 1);
      expect(mine()).toBe(before[1] + (name === 'Market' ? 0 : 1));
    },
  );

  it('splits won cards from the rest of history', async () => {
    mockedBids.mockResolvedValue(dashboard() as never);
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });

    fireEvent.click(await screen.findByRole('tab', { name: /won \(1\)/i }));
    await screen.findByText(/won for/i);
    expect(screen.getByText('140')).toBeTruthy();
    expect(screen.getByRole('button', { name: /view details for ada lovelace/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /history \(2\)/i }));
    await screen.findByText(/not sold/i);
    expect(screen.getByText(/won for/i)).toBeTruthy();
    expect(screen.getByText(/not sold/i)).toBeTruthy();
  });

  it('appends older settled rows from the history cursor without replacing the first page', async () => {
    mockedBids
      .mockResolvedValueOnce({
        ...dashboard(),
        historyCursor: 'next-page',
        historyCount: 3,
      } as never)
      .mockResolvedValueOnce({
        active: [],
        history: [bid({ auctionId: 'auction-older', status: 'SOLD', winning: false })],
        activeCount: 1,
        historyCount: 3,
        wonCount: 1,
        activeCursor: null,
        historyCursor: null,
      } as never);
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    fireEvent.click(screen.getByRole('tab', { name: /history/i }));
    await screen.findByText(/not sold/i);
    expect(screen.getByRole('tab', { name: /history \(3\)/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /load older auctions/i }));

    await screen.findByText(/sold for/i);
    expect(screen.getByText(/not sold/i)).toBeTruthy();
    expect(mockedBids).toHaveBeenNthCalledWith(1);
    expect(mockedBids).toHaveBeenNthCalledWith(2, { history: 'next-page' });
    expect(screen.queryByRole('button', { name: /load older auctions/i })).toBeNull();
  });

  it('appends older live bids independently from auction history', async () => {
    mockedBids
      .mockResolvedValueOnce({ ...dashboard(), activeCursor: 'active-page' } as never)
      .mockResolvedValueOnce({
        active: [bid({ auctionId: 'auction-active-older' })],
        history: [],
        activeCount: 2,
        historyCount: 2,
        wonCount: 1,
        activeCursor: null,
        historyCursor: null,
      } as never);
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    fireEvent.click(screen.getByRole('tab', { name: /my bids/i }));
    await screen.findByText(/top bidder/i);
    fireEvent.click(screen.getByRole('button', { name: /load older bids/i }));

    await waitFor(() => expect(mockedBids).toHaveBeenCalledTimes(2));
    expect(mockedBids).toHaveBeenNthCalledWith(2, { active: 'active-page' });
    expect(screen.getByRole('tab', { name: /my bids \(2\)/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /load older bids/i })).toBeNull();
  });
});

describe('MarketplaceView auction listing dialog', () => {
  it('previews the selected card and lets the player choose an exact copy', async () => {
    mockedCollection.mockResolvedValue({
      cards: [collectionCard('copy-a', 'Ada Lovelace'), collectionCard('copy-b', 'Grace Hopper')],
    } as never);
    mockedCreate.mockResolvedValue({} as never);
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    fireEvent.click(screen.getAllByRole('button', { name: /sell a card/i })[0]!);
    await screen.findByRole('dialog', { name: 'Choose a card to sell' });
    expect(screen.queryByRole('button', { name: /start auction/i })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Choose Grace Hopper' }));
    await screen.findByRole('button', { name: /start auction/i });
    expect(screen.queryByRole('dialog', { name: 'Choose a card to sell' })).toBeNull();
    expect(screen.getByText('Grace Hopper', { selector: 'p' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /start auction/i }));
    await act(async () => {});
    expect(mockedCreate).toHaveBeenCalledWith({
      userCardId: 'copy-b',
      startingBid: 10,
      durationHours: 24,
    });
    // Success closes the modal back to the board.
    expect(screen.queryByText(/card \(2 available\)/i)).toBeNull();
  });

  it('explains an empty shelf without a picker', async () => {
    mockedCollection.mockResolvedValue({ cards: [] } as never);
    render(<MarketplaceView />);
    await screen.findByRole('tab', { name: 'Market' });
    fireEvent.click(screen.getAllByRole('button', { name: /sell a card/i })[0]!);
    await screen.findByText(/no card to sell right now/i);
    expect(screen.queryByRole('button', { name: /start auction/i })).toBeNull();
  });
});

describe('Auction tiles and auction page', () => {
  const auction = {
    id: 'a1',
    status: 'ACTIVE',
    userCardId: 'uc-1',
    startingBid: 10,
    buyoutPrice: null,
    currentBid: 0,
    highestBidderId: null,
    highestBidder: null,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    createdAt: new Date().toISOString(),
    bidsCount: 0,
    seller: { id: 'u-other', username: 'Seller' },
    isSeller: false,
    isHighestBidder: false,
    card: {
      id: 'card-1',
      wikiTitle: 'Albert_Einstein',
      displayTitle: 'Albert Einstein',
      snippet: 'Physicist',
      extract: 'Physicist who developed relativity.',
      imageUrl: null,
      rarity: 'LEGENDARY',
      rarityLabel: 'Legendary',
      raritySlug: 'legendary',
      atk: 10000,
      def: 9302,
      power: 19302,
      pageviews: 1,
    },
  };

  it('removes a sold listing from the market when the sale notification arrives', async () => {
    let sold = false;
    const ownListing = {
      ...auction,
      seller: { id: 'u-me', username: 'Me' },
      isSeller: true,
    };
    mockedList.mockImplementation(
      async () =>
        ({
          auctions: sold ? [] : [ownListing],
        }) as never,
    );
    render(<MarketplaceView />);
    await screen.findByRole('button', { name: /view details for albert einstein/i });
    fireEvent.click(screen.getByRole('tab', { name: /my listings/i }));
    await screen.findByRole('tab', { name: /my listings \(1\/5\)/i });
    fireEvent.click(screen.getByRole('tab', { name: 'Market' }));

    sold = true;
    act(() => {
      window.dispatchEvent(new Event(PLAYER_AUCTION_SALE_EVENT));
    });

    await screen.findByRole('heading', { name: 'No auctions right now' });
    expect(screen.queryByRole('button', { name: /view details for albert einstein/i })).toBeNull();
    expect(screen.getByRole('tab', { name: /my listings \(0\/5\)/i })).toBeTruthy();
  });

  it('opens the lot its address names, and says so when there is none', async () => {
    const id = 'cn06shavc00058m7dja7rkso7';
    asked.address = `lot=${id}`;
    mockedList.mockResolvedValue({ auctions: [{ ...auction, id }] } as never);
    const { unmount } = render(<MarketplaceView />);
    expect(await screen.findByRole('button', { name: /back to the market/i })).toBeTruthy();
    expect(mockedList).toHaveBeenCalledWith({ id });
    expect(screen.getByRole('button', { name: 'Show a friend' })).toBeTruthy();
    unmount();

    mockedList.mockResolvedValue({ auctions: [] } as never);
    render(<MarketplaceView />);
    await waitFor(() => expect(mockedNotify).toHaveBeenCalledWith('This auction can’t be found.'));
    expect(screen.queryByRole('button', { name: /back to the market/i })).toBeNull();
  });

  it('shows a compact tile without buttons and opens the auction page on click', async () => {
    mockedList.mockResolvedValue({ auctions: [auction] } as never);
    render(<MarketplaceView />);
    const tile = await screen.findByRole('button', { name: /albert einstein/i });
    expect(screen.getByText('Starting at')).toBeTruthy();
    expect(screen.getByText(/^by\b/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /bid|buy|cancel/i })).toBeNull();

    fireEvent.click(tile);
    expect(await screen.findByRole('button', { name: /back to the market/i })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Albert Einstein' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /place bid/i })).toBeTruthy();
    // Free players see the card's sale history too: no PRO upsell.
    expect(mockedHistory).toHaveBeenCalledWith(auction.card.id);
    expect(screen.queryByRole('link', { name: /pro members/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /back to the market/i }));
    expect(await screen.findByRole('tab', { name: 'Market' })).toBeTruthy();
  });
  it('keeps the seller and badges only the lots the player bid on', async () => {
    mockedList.mockResolvedValue({
      auctions: [
        { ...auction, id: 'lead', currentBid: 30, isHighestBidder: true, hasBid: true },
        {
          ...auction,
          id: 'outbid',
          currentBid: 40,
          hasBid: true,
          highestBidder: { id: 'u-rival', username: 'Rival' },
        },
        { ...auction, id: 'none', currentBid: 50, highestBidder: { id: 'u-x', username: 'Other' } },
      ],
    } as never);
    render(<MarketplaceView />);
    await screen.findAllByRole('button', { name: /albert einstein/i });
    expect(screen.getAllByText(/^by\b/i)).toHaveLength(3);
    expect(screen.getAllByText('Top bidder')).toHaveLength(1);
    expect(screen.getAllByText('Outbid')).toHaveLength(1);
    expect(screen.queryByText(/Other/)).toBeNull();
  });

  it('offers bidding only, without escrow notes, and opens the card details from the lot', async () => {
    mockedList.mockResolvedValue({ auctions: [{ ...auction, buyoutPrice: 500 }] } as never);
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('button', { name: /albert einstein/i }));
    await screen.findByRole('button', { name: /place bid/i });
    expect(screen.queryByRole('button', { name: /buy now/i })).toBeNull();
    expect(screen.queryByText(/escrow/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /view details for albert einstein/i }));
    expect(await screen.findByRole('dialog', { name: 'Details: Albert Einstein' })).toBeTruthy();
  });

  const standing = {
    id: 'a1',
    status: 'ACTIVE',
    currentBid: 200,
    highestBidderId: 'u-rival',
    highestBidder: { id: 'u-rival', username: 'Rival' },
    expiresAt: auction.expiresAt,
    bidsCount: 2,
    isHighestBidder: false,
    hasBid: true,
    myMaxBid: null,
  };

  it("keeps the player's maximum bid to themselves in streaming mode", async () => {
    mockedList.mockResolvedValue({
      auctions: [{ ...auction, hasBid: true, isHighestBidder: true, myMaxBid: 777 }],
    } as never);
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('button', { name: /albert einstein/i }));
    expect(await screen.findByText('Automatic bid up to 777')).toBeTruthy();
    act(() => {
      window.localStorage.setItem('wikidecks:streaming', 'on');
      window.dispatchEvent(new StorageEvent('storage'));
    });
    expect(screen.queryByText(/777/)).toBeNull();
    expect(screen.getByText('Automatic bid on')).toBeTruthy();
    expect(screen.getByLabelText(/Maximum bid/).className).toContain('text-security');
    window.localStorage.removeItem('wikidecks:streaming');
  });

  it('shows the new price from the refusal itself when a rival bid first', async () => {
    mockedList.mockResolvedValue({ auctions: [auction] } as never);
    vi.mocked(placeAuctionBid).mockRejectedValue(
      new ApiError(409, 'That bid is too low.', { error: 'That bid is too low.', lot: standing }),
    );
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('button', { name: /albert einstein/i }));
    const reads = mockedList.mock.calls.length;
    fireEvent.click(await screen.findByRole('button', { name: /place bid/i }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/someone bid just before you/i);
    expect(screen.getByText('Rival')).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByLabelText('Your bid') as HTMLInputElement).value).toBe('210'),
    );
    expect(mockedList.mock.calls.length).toBe(reads);
  });

  it('asks before a bid that looks like a typing mistake', async () => {
    wallet.coins = 100_000;
    mockedList.mockResolvedValue({ auctions: [auction] } as never);
    vi.mocked(placeAuctionBid).mockRejectedValue(
      new ApiError(409, 'Too low.', { error: 'Too low.', lot: standing }),
    );
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('button', { name: /albert einstein/i }));
    const amount = await screen.findByLabelText('Your bid');
    fireEvent.change(amount, { target: { value: '90000' } });
    fireEvent.click(screen.getByRole('button', { name: /place bid/i }));
    const question = await screen.findByRole('dialog', { name: 'Bid 90,000 WikiCoins?' });
    expect(placeAuctionBid).not.toHaveBeenCalled();

    fireEvent.click(within(question).getByRole('button', { name: 'Change it' }));
    expect(screen.queryByRole('dialog', { name: /^bid /i })).toBeNull();
    expect((amount as HTMLInputElement).value).toBe('90000');

    fireEvent.click(screen.getByRole('button', { name: /place bid/i }));
    const again = await screen.findByRole('dialog', { name: 'Bid 90,000 WikiCoins?' });
    fireEvent.click(within(again).getByRole('button', { name: 'Place bid' }));
    await waitFor(() => expect(placeAuctionBid).toHaveBeenCalledWith('a1', 90_000, undefined));
    expect(placeAuctionBid).toHaveBeenCalledTimes(1);
  });

  it('reads the price every 2 seconds after a bid, and the lists only on leaving', async () => {
    mockedList.mockResolvedValue({ auctions: [auction] } as never);
    vi.mocked(placeAuctionBid).mockResolvedValue({
      auctionId: 'a1',
      amount: 10,
      coinsRemaining: 90,
      outbidBidderId: null,
      extended: false,
      proxyDefended: false,
      leadingBid: 10,
      expiresAt: auction.expiresAt,
      lot: { ...standing, currentBid: 10, isHighestBidder: true, bidsCount: 1 },
    });
    vi.mocked(getLotStanding).mockResolvedValue({ lot: standing });
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('button', { name: /albert einstein/i }));
    const reads = mockedList.mock.calls.length;
    fireEvent.click(await screen.findByRole('button', { name: /place bid/i }));
    await screen.findByText(/top bidder/i);
    expect(await screen.findByText('Rival', undefined, { timeout: 3_000 })).toBeTruthy();
    expect(mockedList.mock.calls.length).toBe(reads);

    fireEvent.click(screen.getByRole('button', { name: /back to the market/i }));
    await waitFor(() => expect(mockedList.mock.calls.length).toBeGreaterThan(reads));
  });

  it('offers WikiCoins in place of the bid form when the player cannot afford the lot', async () => {
    wallet.coins = 1;
    mockedList.mockResolvedValue({
      auctions: [{ ...auction, currentBid: 500, isHighestBidder: false }],
    } as never);
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('button', { name: /albert einstein/i }));
    expect(await screen.findByText(/more WikiCoins to bid/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Buy WikiCoins' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /place bid/i })).toBeNull();
    expect(screen.queryByLabelText('Your bid')).toBeNull();
  });

  it.each([
    ['the winner', { isHighestBidder: true, hasBid: true }, 'You won Albert Einstein!'],
    ['the seller', { isSeller: true }, 'Sold!'],
    ['anyone else', {}, 'Rival won the card.'],
  ])('tells %s how the auction ended', async (_who, mine, text) => {
    mockedList.mockResolvedValue({
      auctions: [
        {
          ...auction,
          ...mine,
          status: 'COMPLETED',
          currentBid: 40,
          highestBidder: { id: 'u-rival', username: 'Rival' },
          expiresAt: new Date(Date.now() - 1000).toISOString(),
        },
      ],
    } as never);
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('button', { name: /albert einstein/i }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /place bid|cancel listing/i })).toBeNull();
  });

  it('lists an unsold card again at the price it had', async () => {
    const lot = { ...auction, id: 'old', userCardId: 'copy-9', status: 'EXPIRED', isSeller: true };
    mockedList.mockImplementation(
      async (query) =>
        ({
          auctions: [],
          unsold: query?.unsold ? [{ ...lot, startingBid: 75 }] : undefined,
        }) as never,
    );
    render(<MarketplaceView />);
    fireEvent.click(await screen.findByRole('tab', { name: /listings/i }));
    fireEvent.click(await screen.findByRole('button', { name: 'List Albert Einstein again' }));
    const price = (await screen.findByRole('spinbutton', {
      name: /^starting price/i,
    })) as HTMLInputElement;
    expect(price.value).toBe('75');
    expect(screen.queryByText('Choose another card')).toBeNull();
  });
});
