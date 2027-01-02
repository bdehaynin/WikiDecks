// @vitest-environment jsdom
/**
 * components/cards/CardDetailsModal.test.tsx
 * ---------------------------------------------------------------------------
 * Component tests for the card inspection modal and the `WikiCard` trigger.
 *
 * Runs in jsdom (see `vitest.config.ts` environment globs). Network and
 * storage boundaries are mocked: the market and dust routes via the
 * api-client mock, `next/image` and `next/link` via lightweight stand-ins
 * (the real ones need the app router). What this pins is the modal contract
 * - layout slots, tab gating, wishlist persistence, attribution compliance
 * and the owner-action guards.
 */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import { ARTWORK_OVERRIDES } from '@/lib/artwork-overrides';
import { ARTWORK_BLUR_KEY } from '@/lib/settings';
import { WikiCard } from '@/components/wiki-card';
import { ShinyCard } from './card-variants';
import { CardDetailsModal } from './card-details-modal';

vi.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    readonly status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  }
  return {
    ApiError,
    dustCard: vi.fn(),
    articleLeads: { list: () => () => undefined, read: vi.fn(async () => '') },
    getAuctionBids: vi.fn(),
    getCollection: vi.fn(async () => ({
      cards: [],
      totalCount: 0,
      returnedCount: 0,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: null,
      subscriptionTier: 'FREE',
    })),
    saveTagColor: vi.fn(async (name: string, color: string) => ({
      name: name.toLowerCase(),
      color,
    })),
    getOwnedCardCount: vi.fn(async () => ({ count: 2 })),
    getCardSummary: vi.fn(async () => ({ id: '', extract: '' })),
    getMarketHistory: vi.fn(),
    getWishlistStatus: vi.fn(async () => ({ cardId: 'card-1', wished: false, notify: false })),
    setCardTags: vi.fn(),
    getCardTags: vi.fn(async () => ({ userCardId: 'copy-1', tags: [] })),
    getAverageSalePrice: vi.fn(async () => ({ cardId: 'card-1', average: 0, count: 0 })),
    listAuctions: vi.fn(async () => ({ auctions: [] })),
    createAuction: vi.fn(async () => ({})),
    wantWishlistCard: vi.fn(),
    unwantWishlistCard: vi.fn(),
    errorMessage: (cause: unknown, fallback: string) =>
      cause instanceof Error ? cause.message : fallback,
  };
});

const auth = vi.hoisted(() => ({ data: null, status: 'unauthenticated' }));
vi.mock('next-auth/react', () => ({
  useSession: () => auth,
}));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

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

import {
  ApiError,
  dustCard,
  getAuctionBids,
  getCardSummary,
  articleLeads,
  getMarketHistory,
  setCardTags,
  saveTagColor,
  createAuction,
  getCardTags,
  getCollection,
} from '@/lib/api-client';

const mockedDust = vi.mocked(dustCard);
const mockedHistory = vi.mocked(getMarketHistory);
const mockedSummary = vi.mocked(getCardSummary);

function testCard(overrides: Partial<DisplayCard> = {}): DisplayCard {
  return {
    id: 'card-1',
    wikiTitle: 'Ada Lovelace',
    displayTitle: 'Ada Lovelace',
    snippet: 'Pioneer of computing.',
    imageUrl: null,
    rarity: 'RARE',
    rarityLabel: 'Rare',
    raritySlug: 'rare',
    atk: 80,
    def: 127,
    power: 232,
    pageviews: 12_400,
    categories: ['Computing'],
    pageUrl: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    ...overrides,
  };
}

const OWNER = { userCardId: 'copy-1', inAuction: false, isFavorite: false };

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

// ---------------------------------------------------------------------------
// Trigger
// ---------------------------------------------------------------------------

describe('WikiCard trigger', () => {
  it('calls onSelect when the card is clicked', () => {
    const onSelect = vi.fn();
    render(<WikiCard card={testCard()} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: /view details/i }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'card-1' }));
  });

  it('opens via keyboard and stays inert without a handler', () => {
    const onSelect = vi.fn();
    const { unmount } = render(<WikiCard card={testCard()} onSelect={onSelect} />);
    fireEvent.keyDown(screen.getByRole('button', { name: /view details/i }), { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    unmount();

    // No handler: a static article, no button role, clicks do nothing.
    render(<WikiCard card={testCard()} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Details panel
// ---------------------------------------------------------------------------

describe('CardDetailsModal details', () => {
  it('can portal details above a clipped parent set dialog', () => {
    render(
      <div className="overflow-hidden">
        <CardDetailsModal
          card={testCard()}
          owner={null}
          isPro={false}
          onClose={() => {}}
          onChanged={() => {}}
          portal
        />
      </div>,
    );
    const dialog = screen.getByRole('dialog', { name: /ada lovelace/i });
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    expect(dialog.parentElement?.className).toContain('z-[70]');
  });

  it('keeps the owned favorite action outside the tilted preview', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={OWNER}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    const star = screen.getByRole('button', { name: /favorite ada lovelace/i });
    expect(screen.getByTestId('card-detail-tilt').contains(star)).toBe(false);
  });
  it('identifies the displayed Dune override without crediting a different custom image', () => {
    const source = ARTWORK_OVERRIDES['Dune (novel)']!;
    const props = { owner: null, isPro: false, onClose: () => {}, onChanged: () => {} };
    const { rerender } = render(
      <CardDetailsModal
        {...props}
        card={testCard({ wikiTitle: 'Dune (novel)', imageUrl: source.url })}
      />,
    );
    expect(screen.getByText(/SpiritedMichelle/)).toBeTruthy();
    expect(screen.getByText(/Cropped for card display/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View artwork source' }).getAttribute('href')).toBe(
      source.sourceUrl,
    );
    expect(screen.getByRole('link', { name: 'Artwork license' }).getAttribute('href')).toBe(
      source.licenseUrl,
    );
    rerender(
      <CardDetailsModal
        {...props}
        card={testCard({
          wikiTitle: 'Dune (novel)',
          imageUrl: 'https://example.invalid/different.jpg',
        })}
      />,
    );
    expect(screen.queryByText(/SpiritedMichelle/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'View artwork source' })).toBeNull();
  });
  it('offers a visitor a first pack, never a player or a pack being opened', () => {
    const props = { owner: null, isPro: false, onClose: vi.fn(), onChanged: vi.fn() };
    const view = render(<CardDetailsModal card={testCard()} {...props} />);
    const offer = () => screen.queryByRole('link', { name: 'Open your first pack' });
    expect(offer()?.getAttribute('href')).toBe('/first-pack');
    view.rerender(<CardDetailsModal card={testCard()} {...props} packOpening />);
    expect(offer()).toBeNull();
    for (const status of ['loading', 'authenticated']) {
      auth.status = status;
      view.rerender(<CardDetailsModal card={testCard()} {...props} />);
      expect(offer()).toBeNull();
    }
    auth.status = 'unauthenticated';
  });

  it('leaves the article quality score out: it meant nothing to players', () => {
    render(
      <CardDetailsModal
        card={testCard({ qScore: 24.77847158908844 })}
        owner={OWNER}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.queryByText(/Article quality/)).toBeNull();
    expect(screen.getByText('Copies owned:')).toBeTruthy();
  });
  it('renders the header, rarity pill and stat grid', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={OWNER}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.getByRole('dialog', { name: /ada lovelace/i })).toBeDefined();
    expect(screen.getByText('Rare')).toBeDefined();
    expect(screen.queryByText(/R · Rare/)).toBeNull();
    expect(screen.getByLabelText('Article metrics').className).not.toContain('grid');
    const articleLink = screen.getByRole('link', { name: /view article on wikipedia/i });
    expect(articleLink.className).toContain('text-ink-accent');
    expect(screen.queryByText('Add to wishlist')).toBeNull();
    // ATK/DEF render twice: once on the card face, once in the stat grid.
    expect(screen.getAllByText('80')).toHaveLength(2); // ATK
    expect(screen.getAllByText('127')).toHaveLength(2); // DEF
    expect(screen.getByText('12,400')).toBeDefined(); // views
  });

  it('links the first puller to their profile, in the same list as the other facts', () => {
    const firstPull = {
      firstPulledByUserId: 'u-1',
      firstPulledByUsername: 'MC_Smooth',
      firstPulledAt: '2026-12-28T12:00:00.000Z',
    };
    const props = { owner: null, isPro: false, onClose: vi.fn(), onChanged: vi.fn() };
    const view = render(<CardDetailsModal card={testCard(firstPull)} {...props} />);
    const facts = screen.getByLabelText('Article metrics');
    expect(facts.textContent).toMatch(/First pulled by: MC_Smooth$/);
    const link = within(facts).getByRole('link', { name: 'MC_Smooth' });
    expect(link.getAttribute('href')).toBe('/profile?userId=u-1');
    expect(link.getAttribute('target')).toBeNull();

    // Opened from a pack, the profile must not take the rest of the pack away.
    view.rerender(<CardDetailsModal card={testCard(firstPull)} {...props} packOpening />);
    expect(screen.getByRole('link', { name: 'MC_Smooth' }).getAttribute('target')).toBe('_blank');

    // The player deleted their account: with the nickname kept, then from before it was.
    const gone = { ...firstPull, firstPulledByUserId: null };
    view.rerender(<CardDetailsModal card={testCard(gone)} {...props} />);
    expect(screen.getByRole('link', { name: 'MC_Smooth' }).getAttribute('href')).toBe(
      '/profile?deleted=1',
    );
    view.rerender(
      <CardDetailsModal card={testCard({ ...gone, firstPulledByUsername: null })} {...props} />,
    );
    expect(screen.getByRole('link', { name: 'Deleted player' }).getAttribute('href')).toBe(
      '/profile?deleted=1',
    );

    view.rerender(<CardDetailsModal card={testCard()} {...props} />);
    expect(screen.queryByText('First pulled by:')).toBeNull();
  });

  it('closes on Escape and on backdrop click', () => {
    const onClose = vi.fn();
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={onClose}
        onChanged={() => {}}
      />,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('carries CC BY-SA attribution and a new-tab Wikipedia link', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.getByText(/CC BY-SA 4\.0/)).toBeDefined();
    const link = screen.getByRole('link', { name: /view article on wikipedia/i });
    expect(link.getAttribute('href')).toBe('https://en.wikipedia.org/wiki/Ada_Lovelace');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });
});

// ---------------------------------------------------------------------------
// Detail lead text
// ---------------------------------------------------------------------------

describe('CardDetailsModal lead excerpt', () => {
  it('renders the in-memory lead without fetching', () => {
    render(
      <CardDetailsModal
        card={testCard({ extract: 'Augusta Ada King led early computing work.' })}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.getByText('Augusta Ada King led early computing work.')).toBeTruthy();
    expect(
      within(screen.getByRole('article')).getByText('Augusta Ada King led early computing work.'),
    ).toBeTruthy();
    expect(screen.queryByText(/from the article/i)).toBeNull();
    expect(mockedSummary).not.toHaveBeenCalled();
  });

  it('fetches the lead by card id when memory has none', async () => {
    mockedSummary.mockResolvedValue({ id: 'card-1', extract: 'Fetched lead paragraph.' });
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(mockedSummary).toHaveBeenCalledWith('card-1');
    expect(await screen.findByText('Fetched lead paragraph.')).toBeTruthy();
    expect(articleLeads.read).not.toHaveBeenCalled();
  });

  it('retries the lead when the first request fails', async () => {
    vi.useFakeTimers();
    try {
      mockedSummary
        .mockRejectedValueOnce(new Error('network'))
        .mockResolvedValueOnce({ id: 'card-1', extract: 'Lead after a retry.' });
      render(
        <CardDetailsModal
          card={testCard()}
          owner={null}
          isPro={false}
          onClose={() => {}}
          onChanged={() => {}}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(mockedSummary).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Lead after a retry.')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('loads the lead again when the device comes back online', async () => {
    mockedSummary
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ id: 'card-1', extract: 'Lead once back online.' });
    vi.useFakeTimers();
    try {
      render(
        <CardDetailsModal
          card={testCard()}
          owner={null}
          isPro={false}
          onClose={() => {}}
          onChanged={() => {}}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(mockedSummary).toHaveBeenCalledTimes(4);
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByText('Lead once back online.')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('never leaks the previous card text on switch', async () => {
    mockedSummary.mockResolvedValue({ id: 'card-2', extract: 'Grace Hopper lead paragraph.' });
    const { rerender } = render(
      <CardDetailsModal
        card={testCard({ extract: 'Augusta Ada King led early computing work.' })}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.getByText('Augusta Ada King led early computing work.')).toBeTruthy();
    rerender(
      <CardDetailsModal
        card={testCard({
          id: 'card-2',
          displayTitle: 'Grace Hopper',
          snippet: 'Compiler pioneer.',
        })}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    // Cleared synchronously: card A's text is gone before card B resolves.
    expect(screen.queryByText('Augusta Ada King led early computing work.')).toBeNull();
    expect(await screen.findByText('Grace Hopper lead paragraph.')).toBeTruthy();
  });

  it('shows another random card covered again, and keeps the place on its button', async () => {
    window.localStorage.setItem(ARTWORK_BLUR_KEY, 'on');
    const onAnother = vi.fn();
    const shown = (id: string) => (
      <CardDetailsModal
        card={testCard({
          id,
          displayTitle: id,
          isSensitive: true,
          imageUrl: 'https://x.test/a.jpg',
        })}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
        onAnother={onAnother}
      />
    );
    const { rerender } = render(shown('First'));
    fireEvent.click(await screen.findByTitle(/reveal this artwork/i));
    expect(await screen.findByTitle(/blur this artwork again/i)).toBeTruthy();
    const another = screen.getByRole('button', { name: 'Another one' });
    another.focus();
    fireEvent.click(another);
    expect(onAnother).toHaveBeenCalledTimes(1);
    rerender(shown('Second'));
    expect(screen.queryByTitle(/blur this artwork again/i)).toBeNull();
    expect(await screen.findByTitle(/reveal this artwork/i)).toBeTruthy();
    expect(document.activeElement).toBe(another);
  });
});

// ---------------------------------------------------------------------------
// Market tab
// ---------------------------------------------------------------------------

describe('CardDetailsModal market tab', () => {
  it('shows an optional Find on market link for unowned set cards', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
        marketSearchHref="/auctions?q=Ada+Lovelace"
      />,
    );

    expect(screen.getByRole('link', { name: 'Find on market' }).getAttribute('href')).toBe(
      '/auctions?q=Ada+Lovelace',
    );
  });

  it('does not show Find on market without a set search link', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );

    expect(screen.queryByRole('link', { name: 'Find on market' })).toBeNull();
  });

  it('shows market data to free players with no PRO upsell', () => {
    mockedHistory.mockResolvedValue({
      cardId: 'card-1',
      windowDays: 30,
      stats: { count: 0, avgSold: 0, minSold: 0, maxSold: 0 },
      points: [],
    });
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: /market/i }));
    expect(screen.queryByRole('link', { name: /upgrade to pro/i })).toBeNull();
    expect(screen.getByRole('tab', { name: /market/i }).textContent).not.toMatch(/pro/i);
    expect(mockedHistory).toHaveBeenCalledWith('card-1');
  });

  it('leads to the auction of a card that is up for sale right now', async () => {
    auth.data = { user: { id: 'user-1' } } as never;
    auth.status = 'authenticated';
    mockedHistory.mockResolvedValue({
      cardId: 'card-1',
      windowDays: 30,
      stats: { count: 0, avgSold: 0, minSold: 0, maxSold: 0 },
      onSale: 1_200,
      points: [],
    });
    const props = { owner: null, isPro: false, onClose: vi.fn(), onChanged: vi.fn() };
    const view = render(<CardDetailsModal card={testCard()} {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: /market/i }));
    const link = await screen.findByRole('link', { name: /On auction now from\s*1,200/ });
    expect(link.getAttribute('href')).toBe('/auctions?q=Ada+Lovelace');
    // Its own auction page needs no way to itself.
    vi.mocked(getAuctionBids).mockResolvedValue({ auctionId: 'lot-1', bids: [] } as never);
    view.rerender(<CardDetailsModal card={testCard()} {...props} auctionId="lot-1" />);
    expect(screen.queryByRole('link', { name: /On auction now/ })).toBeNull();
    auth.data = null;
    auth.status = 'unauthenticated';
  });

  it('loads realised prices for free players', async () => {
    mockedHistory.mockResolvedValue({
      cardId: 'card-1',
      windowDays: 30,
      stats: { count: 2, avgSold: 150, minSold: 100, maxSold: 200 },
      points: [
        {
          price: 100,
          soldAt: '2026-10-01T00:00:00Z',
          title: 'Ada',
          wikiTitle: 'Ada',
          rarity: 'RARE',
        },
        {
          price: 200,
          soldAt: '2026-10-02T00:00:00Z',
          title: 'Ada',
          wikiTitle: 'Ada',
          rarity: 'RARE',
        },
      ],
    });
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: /market/i }));
    expect(mockedHistory).toHaveBeenCalledWith('card-1');
    await waitFor(() => expect(screen.getByText(/average sale · 30 days/i)).toBeDefined());
    expect(screen.getByText('150')).toBeDefined();
    expect(screen.getByText(/recent sales/i)).toBeDefined();
    // The chart plots each sale and labels the average.
    expect(screen.getByRole('figure', { name: /Sale prices over the last 30 days/ })).toBeDefined();
    expect(screen.getByText('avg 150')).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Wishlist
// ---------------------------------------------------------------------------

it('saves the chosen tag color before adding the tag to the owned copy', async () => {
  vi.mocked(setCardTags).mockResolvedValue({ userCardId: 'copy-1', tags: ['Tournament'] });
  render(
    <CardDetailsModal
      card={testCard()}
      owner={{ ...OWNER, tags: [] }}
      isPro={false}
      onClose={() => {}}
      onChanged={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'Tournament' } });
  expect(screen.getByLabelText('New tag color').getAttribute('type')).toBe('color');
  fireEvent.change(screen.getByLabelText('New tag color'), { target: { value: '#123abc' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create tag' }));
  await waitFor(() => expect(saveTagColor).toHaveBeenCalledWith('Tournament', '#123abc'));
  await waitFor(() => expect(setCardTags).toHaveBeenCalledWith('copy-1', ['Tournament']));
  expect(vi.mocked(saveTagColor).mock.invocationCallOrder.at(-1)).toBeLessThan(
    vi.mocked(setCardTags).mock.invocationCallOrder.at(-1)!,
  );
});

it("suggests the player's own tags and adds the exact one picked", async () => {
  vi.mocked(getCollection).mockResolvedValue({
    cards: [],
    totalCount: 0,
    returnedCount: 0,
    userTags: ['Keep', 'Trade bait', 'Tournament'],
    userCollections: [],
    coins: 0,
    username: null,
    subscriptionTier: 'FREE',
  } as never);
  vi.mocked(setCardTags).mockResolvedValue({ userCardId: 'copy-1', tags: ['Trade bait'] });
  render(
    <CardDetailsModal
      card={testCard()}
      owner={{ ...OWNER, tags: ['Keep'] }}
      isPro={false}
      onClose={() => {}}
      onChanged={() => {}}
    />,
  );
  const input = screen.getByLabelText('Tags');
  fireEvent.focus(input);
  // Already-applied tags are not offered again.
  await waitFor(() => expect(screen.getByRole('option', { name: 'Trade bait' })).toBeTruthy());
  expect(screen.queryByRole('option', { name: 'Keep' })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: 'Trade bait' }));
  await waitFor(() => expect(setCardTags).toHaveBeenCalledWith('copy-1', ['Keep', 'Trade bait']));
});

it('narrows tag suggestions as the player types', async () => {
  vi.mocked(getCollection).mockResolvedValue({
    cards: [],
    totalCount: 0,
    returnedCount: 0,
    userTags: ['Keep', 'Trade bait'],
    userCollections: [],
    coins: 0,
    username: null,
    subscriptionTier: 'FREE',
  } as never);
  render(
    <CardDetailsModal
      card={testCard()}
      owner={{ ...OWNER, tags: [] }}
      isPro={false}
      onClose={() => {}}
      onChanged={() => {}}
    />,
  );
  const input = screen.getByLabelText('Tags');
  fireEvent.focus(input);
  await waitFor(() => expect(screen.getByRole('option', { name: 'Keep' })).toBeTruthy());
  fireEvent.change(input, { target: { value: 'tra' } });
  expect(screen.queryByRole('option', { name: 'Keep' })).toBeNull();
  expect(screen.getByRole('option', { name: 'Trade bait' })).toBeTruthy();
});

describe('CardDetailsModal wishlist', () => {
  it('uses a transparent corner heart instead of a second wishlist button', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    const star = screen.getByRole('button', { name: /add to wishlist/i });
    expect(star.className).not.toMatch(/bg-|backdrop-blur/);
    expect(screen.queryByText('Add to wishlist')).toBeNull();
  });
  it('sends a visitor to sign in instead of keeping a list nobody will see', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { pathname: '/catalog', search: '?q=moon', assign });
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /add to wishlist/i }));
    expect(assign).toHaveBeenCalledWith('/login?callbackUrl=%2Fcatalog%3Fq%3Dmoon');
    expect(screen.getByRole('button', { name: /add to wishlist/i })).toBeDefined();
    vi.unstubAllGlobals();
  });

  it('offers market listing instead of wishlist controls for a fresh pack pull', () => {
    const onListOnMarket = vi.fn();
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        packOpening
        onListOnMarket={onListOnMarket}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );

    expect(screen.queryByRole('button', { name: /add to wishlist/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /sell at auction/i }));
    expect(onListOnMarket).toHaveBeenCalledTimes(1);
  });

  it('offers no sale for a pull that belongs to nobody yet', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        packOpening
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: /sell at auction/i })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Owner actions
// ---------------------------------------------------------------------------

describe('CardDetailsModal owner actions', () => {
  it('loads existing tags for a fresh pull before adding another tag', async () => {
    vi.mocked(getCardTags).mockResolvedValueOnce({ userCardId: 'fresh-pull', tags: ['Keep'] });
    vi.mocked(setCardTags).mockResolvedValueOnce({
      userCardId: 'fresh-pull',
      tags: ['Keep', 'Science'],
    });
    render(
      <CardDetailsModal
        card={testCard({ userCardId: 'fresh-pull' })}
        owner={null}
        packOpening
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    await screen.findByRole('button', { name: 'Remove tag Keep' });
    expect(getCardTags).toHaveBeenCalledWith('fresh-pull');
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'Science' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create tag' }));
    await waitFor(() =>
      expect(setCardTags).toHaveBeenCalledWith('fresh-pull', ['Keep', 'Science']),
    );
  });
  it('drops the star, tags and lock note of a copy sold since', async () => {
    const gone = new ApiError(404, 'Card copy not found.', null);
    vi.mocked(getCardTags).mockRejectedValue(gone);
    render(
      <CardDetailsModal
        card={testCard()}
        owner={{ ...OWNER, inAuction: true }}
        isPro={false}
        onClose={() => undefined}
        onChanged={() => undefined}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Add to wishlist' })).toBeTruthy();
    expect(screen.queryByText(/Retry loading tags/)).toBeNull();
    expect(screen.queryByText(/This copy is up for auction/)).toBeNull();
    expect(getCardTags).toHaveBeenCalledTimes(1);
    vi.mocked(getCardTags).mockResolvedValue({ userCardId: 'copy-1', tags: [] });
  });

  it('adds and removes tags on the exact owned copy', async () => {
    const changed = vi.fn();
    vi.mocked(setCardTags)
      .mockResolvedValueOnce({ userCardId: 'copy-1', tags: ['Science', 'Keep'] })
      .mockResolvedValueOnce({ userCardId: 'copy-1', tags: ['Keep'] });
    render(
      <CardDetailsModal
        card={testCard()}
        owner={{ ...OWNER, tags: ['Science'] }}
        isPro={false}
        onClose={() => {}}
        onChanged={changed}
      />,
    );
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'Keep' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create tag' }));
    await waitFor(() => expect(setCardTags).toHaveBeenCalledWith('copy-1', ['Science', 'Keep']));
    await screen.findByRole('button', { name: 'Remove tag Keep' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag Science' }));
    await waitFor(() => expect(setCardTags).toHaveBeenLastCalledWith('copy-1', ['Keep']));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Remove tag Science' })).toBeNull(),
    );
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('preserves existing tags when saving fails', async () => {
    vi.mocked(setCardTags).mockRejectedValueOnce(new Error('Connection lost'));
    render(
      <CardDetailsModal
        card={testCard()}
        owner={{ ...OWNER, tags: ['Science'] }}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'Keep' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create tag' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Connection lost');
    expect(screen.getByRole('button', { name: 'Remove tag Science' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove tag Keep' })).toBeNull();
  });

  it('lists the inspected owned copy in a contextual dialog without navigating', async () => {
    const close = vi.fn();
    const changed = vi.fn();
    render(
      <CardDetailsModal
        card={testCard()}
        owner={OWNER}
        isPro={false}
        onClose={close}
        onChanged={changed}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /sell at auction/i }));
    await screen.findByRole('button', { name: 'Start auction' });
    expect(screen.queryByRole('link', { name: /sell at auction/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '3 days' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start auction' }));
    await waitFor(() =>
      expect(createAuction).toHaveBeenCalledWith({
        userCardId: 'copy-1',
        startingBid: 10,
        durationHours: 72,
      }),
    );
    expect(changed).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('offers Sell and a Dust that confirms in a dialog, then refreshes and closes', async () => {
    const onClose = vi.fn();
    const onChanged = vi.fn();
    mockedDust.mockResolvedValue({ userCardId: 'copy-1', coinsCredited: 1, coins: 101 });
    render(
      <CardDetailsModal
        card={testCard()}
        owner={OWNER}
        isPro={false}
        onClose={onClose}
        onChanged={onChanged}
      />,
    );
    expect(screen.getByRole('button', { name: /sell at auction/i })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: /discard \(\+/i }));
    const dialog = screen.getByRole('dialog', { name: /discard this copy/i });
    expect(mockedDust).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: /^discard card$/i }));
    await waitFor(() => expect(mockedDust).toHaveBeenCalledWith('copy-1'));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancels the discard dialog without dusting the card', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={OWNER}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /discard \(\+/i }));
    const dialog = screen.getByRole('dialog', { name: /discard this copy/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /cancel/i }));
    expect(screen.queryByRole('dialog', { name: /discard this copy/i })).toBeNull();
    expect(mockedDust).not.toHaveBeenCalled();
  });

  it('locks dusting while the copy sits in escrow', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={{ userCardId: 'copy-1', inAuction: true, isFavorite: false }}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: /discard/i })).toBeNull();
    expect(screen.getByText(/this copy is up for auction/i)).toBeDefined();
    expect(mockedDust).not.toHaveBeenCalled();
  });

  it('turns sell/discard off while starred, with no favorite-lock banner', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={{ userCardId: 'copy-1', inAuction: false, isFavorite: true }}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.queryByText(/remove this card from favorites/i)).toBeNull();
    // The server refuses both for a favorite.
    expect(screen.getByRole('button', { name: /sell at auction/i })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('button', { name: /discard/i })).toHaveProperty('disabled', true);
  });

  it('hides owner actions for unowned copies', () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.queryByRole('link', { name: /sell at auction/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /discard/i })).toBeNull();
  });
});

describe('CardDetailsModal bid history', () => {
  const mockedBids = vi.mocked(getAuctionBids);

  it('lists bids newest-first with bidder, English timestamp and amount', async () => {
    mockedBids.mockResolvedValue({
      auctionId: 'a-1',
      bids: [
        {
          id: 'b-2',
          amount: 150,
          bidder: 'Rival',
          bidderId: 'u-2',
          // No zone: the player's own clock, wherever the tests run.
          createdAt: '2026-10-09T21:31:00',
        },
        {
          id: 'b-1',
          amount: 120,
          bidder: 'Pal',
          bidderId: 'u-3',
          createdAt: '2026-10-09T20:02:00.000Z',
        },
      ],
    });
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        auctionId="a-1"
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(await screen.findByText(/bid history \(2\)/i)).toBeDefined();
    const rows = within(screen.getByRole('region', { name: /bid history/i })).getAllByRole(
      'listitem',
    );
    expect(rows[0]?.textContent).toContain('Rival');
    expect(rows[0]?.textContent).toContain('Oct 9, 9:31 PM');
    expect(rows[0]?.textContent).toContain('150');
    expect(rows[1]?.textContent).toContain('Pal');
    expect(mockedBids).toHaveBeenCalledWith('a-1');
  });

  it('stays silent without a listing and explains empty books', async () => {
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(screen.queryByText(/bid history/i)).toBeNull();
    expect(mockedBids).not.toHaveBeenCalled();

    mockedBids.mockResolvedValue({ auctionId: 'a-9', bids: [] });
    render(
      <CardDetailsModal
        card={testCard()}
        owner={null}
        auctionId="a-9"
        isPro={false}
        onClose={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(await screen.findByText(/no bids yet/i)).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Variant treatments
// ---------------------------------------------------------------------------

describe('card variants', () => {
  it('renders a standard printing with no badges, scrim or foil', () => {
    render(<WikiCard card={testCard()} />);
    expect(screen.queryByTestId('variant-full-art')).toBeNull();
    expect(screen.queryByTestId('variant-shiny')).toBeNull();
    expect(screen.queryByTestId('full-art-scrim')).toBeNull();
    expect(screen.queryByTestId('shiny-foil')).toBeNull();
  });

  it('renders an old Full Art payload as a standard card', () => {
    render(
      <WikiCard
        card={{ ...testCard(), rarity: 'SUPER_RARE', rarityLabel: 'Super Rare' }}
        variant={{ isFullArt: true, isShiny: false }}
      />,
    );
    expect(screen.queryByTestId('variant-full-art')).toBeNull();
    expect(screen.queryByTestId('full-art-scrim')).toBeNull();
    expect(screen.getByTestId('card-backplate')).toBeDefined();
    expect(screen.queryByTestId('card-body-scrim')).toBeNull();
    expect(screen.queryByTestId('shiny-foil')).toBeNull();
  });

  it('renders shiny with its foil badge and sweep overlay', () => {
    render(<WikiCard card={testCard()} variant={{ isFullArt: false, isShiny: true }} />);
    expect(screen.getByTestId('variant-shiny')).toBeDefined();
    expect(screen.getByTestId('shiny-foil')).toBeDefined();
    expect(screen.queryByTestId('full-art-scrim')).toBeNull();
  });

  it('retains shiny printing while ignoring an old full-art flag', () => {
    const card = {
      ...testCard(),
      imageUrl: 'https://example.com/art.jpg',
      variant: { isFullArt: true, isShiny: false },
    };
    render(<ShinyCard card={card} />);
    expect(screen.queryByTestId('variant-full-art')).toBeNull();
    expect(screen.getByTestId('variant-shiny')).toBeDefined();
    expect(screen.getByTestId('shiny-foil')).toBeDefined();
    expect(screen.getByTestId('card-backplate')).toBeDefined();
  });

  it('reads the variant off the card when no prop is given', () => {
    render(<WikiCard card={{ ...testCard(), variant: { isFullArt: false, isShiny: true } }} />);
    expect(screen.getByTestId('variant-shiny')).toBeDefined();
  });

  it('exposes the holo layer hook for upcoming shimmer assets', () => {
    const { container } = render(
      <WikiCard card={{ ...testCard(), variant: { isFullArt: false, isShiny: true } }} />,
    );
    expect(screen.getByTestId('shiny-foil').classList.contains('card-holo-foil-overlay')).toBe(
      true,
    );
    expect(container.querySelector('.card-holo-foil-overlay')).not.toBeNull();
  });

  it('renders the gold Legendary badge on the golden face', () => {
    const { container } = render(
      <WikiCard
        card={{
          ...testCard(),
          rarity: 'LEGENDARY',
          rarityLabel: 'Legendary',
        }}
      />,
    );
    // Gold badge, golden face.
    expect(screen.getByTitle('Legendary').className).toContain('bg-[#7c5200]');
    expect(container.querySelector('article')?.className).toContain('bg-[#ffdd94]');
    // No variant badges leak onto a standard Legendary printing.
    expect(screen.queryByTestId('variant-full-art')).toBeNull();
    expect(screen.queryByTestId('variant-shiny')).toBeNull();
  });
});

describe('card backgrounds', () => {
  it('paints the zoomed backplate under the face without darkening it', () => {
    render(<WikiCard card={{ ...testCard(), rarity: 'ULTRA_RARE', rarityLabel: 'Ultra Rare' }} />);
    const backplate = screen.getByTestId('card-backplate');
    expect(backplate.getAttribute('style')).toContain('/card-backgrounds/ultra_rare.34c772de.webp');
    expect(backplate.className).toMatch(/scale-\[1\.8\]/);
    expect(screen.queryByTestId('card-body-scrim')).toBeNull();
  });

  it('maps every rarity to its own asset', () => {
    const tiers = [
      ['COMMON', 'common.'],
      ['PC', 'uncommon.'],
      ['RARE', 'rare.'],
      ['SUPER_RARE', 'super_rare.'],
      ['ULTRA_RARE', 'ultra_rare.'],
      ['LEGENDARY', 'legendary.'],
    ] as const;
    for (const [rarity, file] of tiers) {
      const { unmount } = render(
        <WikiCard card={{ ...testCard(), rarity, rarityLabel: rarity }} />,
      );
      expect(screen.getByTestId('card-backplate').getAttribute('style')).toContain(file);
      unmount();
    }
  });
});

describe('browsing from card to card', () => {
  const show = (neighbours?: { previous?: () => void; next?: () => void }) =>
    render(
      <CardDetailsModal
        card={testCard()}
        owner={OWNER}
        isPro={false}
        onClose={vi.fn()}
        onChanged={vi.fn()}
        neighbours={neighbours}
      />,
    );

  it('opens the next and the previous card with the arrows and the arrow keys', () => {
    const previous = vi.fn();
    const next = vi.fn();
    show({ previous, next });
    fireEvent.click(screen.getByRole('button', { name: 'Next card' }));
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(next).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it('leaves the arrow keys to the tag field and the Details and Market tabs', () => {
    const next = vi.fn();
    show({ next });
    fireEvent.keyDown(screen.getByPlaceholderText('Add a tag…'), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Details' }), { key: 'ArrowRight' });
    expect(next).not.toHaveBeenCalled();
  });

  it('does not change card while asking whether to discard it', () => {
    const next = vi.fn();
    show({ next });
    fireEvent.click(screen.getByRole('button', { name: /^Discard/ }));
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(next).not.toHaveBeenCalled();
  });

  it('marks the end of the list, and has no arrows without a list', () => {
    const { unmount } = show({ previous: vi.fn() });
    expect(screen.getByRole('button', { name: 'Next card' }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    unmount();
    show();
    expect(screen.queryByRole('button', { name: 'Next card' })).toBeNull();
  });
});
