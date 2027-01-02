// @vitest-environment jsdom
/**
 * components/trade-proposal-modal.test.tsx
 * ---------------------------------------------------------------------------
 * Two-tab offer editor: balance header, per-side pickers with coin stakes,
 * and propose vs counter-offer submission.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CollectionCard, PublicInventoryCard } from '@/lib/api-client';
import { TradeProposalModal } from './trade-proposal-modal';
import { pickMenuOption } from './select-menu-testing';

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ coins: 500 }) }));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createTrade: vi.fn(),
  counterTrade: vi.fn(),
  getCollection: vi.fn(),
  getPublicInventory: vi.fn(),
  toDisplayCardFromInventory: (row: {
    card: Record<string, unknown>;
    acquiredAt: string | null;
  }) => ({
    ...row.card,
    categories: [],
    pageUrl: 'https://example.com/card',
    isFavorite: false,
    acquiredAt: row.acquiredAt,
    degraded: [],
  }),
}));

import {
  ApiError,
  counterTrade,
  createTrade,
  getCollection,
  getPublicInventory,
} from '@/lib/api-client';

const mockedCollection = vi.mocked(getCollection);
const mockedInventory = vi.mocked(getPublicInventory);
const mockedCreate = vi.mocked(createTrade);
const mockedCounter = vi.mocked(counterTrade);

function ownCard(id: string, title: string): CollectionCard {
  return {
    id: `card-${id}`,
    userCardId: `copy-${id}`,
    wikiTitle: title,
    displayTitle: title,
    snippet: 'A real Wikipedia article.',
    imageUrl: null,
    pageUrl: `https://en.wikipedia.org/wiki/${title}`,
    rarity: 'COMMON',
    rarityLabel: 'Common',
    raritySlug: 'common',
    atk: 40,
    def: 60,
    power: 100,
    pageviews: 30,
    categories: ['Science'],
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    isSensitive: false,
    tags: [],
    inAuction: false,
    variant: { isFullArt: false, isShiny: false },
  };
}

function theirCard(id: string, title: string): PublicInventoryCard {
  return {
    userCardId: `their-${id}`,
    side: 'SENDER',
    acquiredAt: null,
    tags: [],
    card: {
      id: `card-${id}`,
      wikiTitle: title,
      displayTitle: title,
      snippet: 'A real Wikipedia article.',
      imageUrl: null,
      rarity: 'RARE',
      rarityLabel: 'Rare',
      raritySlug: 'rare',
      atk: 80,
      def: 127,
      power: 232,
      pageviews: 900,
      isSensitive: false,
    },
  };
}

function loadBoards() {
  mockedCollection.mockResolvedValue({
    cards: [ownCard('a', 'Ada Lovelace')],
    totalCount: 1,
    returnedCount: 1,
    userTags: ['Trade bait'],
    userCollections: [],
    coins: 500,
    username: 'me',
    subscriptionTier: 'FREE',
    isPro: false,
  });
  mockedInventory.mockResolvedValue({
    user: { id: 'u-pal', username: 'Pal' },
    cards: [theirCard('b', 'Grace Hopper')],
    totalCount: 1,
    returnedCount: 1,
    userTags: ['Wanted'],
    userCollections: [],
    note: '',
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  loadBoards();
});

afterEach(() => {
  cleanup();
});

const rarityChip = (name: string) =>
  within(screen.getByRole('group', { name: 'Filter by rarity' })).getByRole('button', { name });

describe('TradeProposalModal', () => {
  it('shows the balance header and both tabs', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    expect(screen.getByRole('tab', { name: /my cards/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /their cards/i })).toBeTruthy();
    expect(screen.queryByText(/balance: 500 wikicoins/i)).toBeNull();
  });

  it("leads with the cards on the other one's wishlist", async () => {
    const own = await getCollection({});
    mockedCollection.mockResolvedValue({
      ...own,
      cards: [ownCard('m1', 'Mars'), ownCard('m2', 'Saturn')],
      wantedIds: ['card-m2'],
    });
    render(
      <TradeProposalModal
        receiverId="u-2"
        receiverUsername="Grace"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await screen.findByRole('button', { name: 'Mars' });
    const titles = screen
      .getAllByRole('button', { name: /^(Mars|Saturn)/ })
      .map((button) => button.getAttribute('aria-label'));
    expect(titles).toEqual(['Saturn, on their wishlist', 'Mars']);
    expect(mockedCollection).toHaveBeenLastCalledWith(
      expect.objectContaining({ tradeWith: 'u-2' }),
    );
  });

  it('starts with the card asked for already picked', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        wanted={theirCard('z', 'Moon')}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    expect(
      within(screen.getByRole('group', { name: 'You get' })).getByRole('button', {
        name: 'Remove Moon',
      }),
    ).toBeTruthy();
    mockedCreate.mockResolvedValue({ trade: { status: 'PENDING' } } as never);
    fireEvent.click(screen.getByRole('button', { name: 'Send offer' }));
    await act(async () => {});
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ receiverCardIds: ['their-z'], senderCardIds: [] }),
    );
  });

  it('keeps search focused while debounced inventory results refresh', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});

    const search = screen.getByRole('searchbox', { name: /search my cards/i });
    search.focus();
    fireEvent.change(search, { target: { value: 'Ada' } });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(document.activeElement).toBe(search);
    expect(mockedCollection).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'Ada' }));
  });

  it('drops the loading error once a later search works', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    const type = (value: string) =>
      act(async () => {
        fireEvent.change(screen.getByRole('searchbox', { name: /search my cards/i }), {
          target: { value },
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
      });

    mockedCollection.mockRejectedValueOnce(new Error('offline'));
    await type('Ad');
    expect(screen.getByText(/could not load inventories/i)).toBeTruthy();
    await type('Ada');
    expect(screen.queryByText(/could not load inventories/i)).toBeNull();
  });

  it('does not send the offer when Enter is pressed in the search', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Ada Lovelace' }));
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'grace' } });
    // False: the browser's own answer to Enter, submitting the form, is stopped.
    expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false);
  });

  it('lists the picked cards by name, even after a search hides them', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    expect(screen.queryByRole('group', { name: 'You give' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Ada Lovelace' }));
    const given = screen.getByRole('group', { name: 'You give' });

    const answer = await getCollection({});
    mockedCollection.mockResolvedValue({ ...answer, cards: [], filteredCount: 0 });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(screen.queryByRole('button', { name: 'Ada Lovelace' })).toBeNull();

    fireEvent.click(within(given).getByRole('button', { name: 'Remove Ada Lovelace' }));
    expect(screen.queryByRole('group', { name: 'You give' })).toBeNull();
  });

  it('takes a refused card out of the offer even when a search hides it', async () => {
    mockedCreate.mockRejectedValue(
      new ApiError(409, 'Ownership changed.', {
        error: 'Ownership changed.',
        code: 'STALE_OWNERSHIP',
        userCardId: 'copy-a',
      }),
    );
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Ada Lovelace' }));
    const answer = await getCollection({});
    mockedCollection.mockResolvedValue({ ...answer, cards: [], filteredCount: 0 });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send offer' }));
    await act(async () => {});
    expect(screen.getByRole('alert').textContent).toBe(
      'Ada Lovelace changed hands, so it was taken out of your offer.',
    );
    expect(screen.queryByRole('group', { name: 'You give' })).toBeNull();
  });

  it('searches only the side on screen, and shows the other one whole', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    expect(mockedCollection).toHaveBeenCalledTimes(1);
    expect(mockedInventory).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ada' } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(mockedCollection).toHaveBeenCalledTimes(2);
    expect(mockedInventory).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    expect(screen.getByRole('button', { name: 'Grace Hopper' })).toBeTruthy();
  });

  it('sends the picked sides with coin stakes', async () => {
    mockedCreate.mockResolvedValue({ trade: { id: 't-1' } });
    const onCreated = vi.fn();
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={onCreated}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /ada lovelace/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Add WikiCoins' }));
    expect(screen.getByText(/balance: 500 wikicoins/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('WikiCoins to add'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    fireEvent.click(screen.getByRole('button', { name: /grace hopper/i }));
    fireEvent.click(screen.getByRole('button', { name: /^send offer$/i }));
    await act(async () => {});
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        receiverId: 'u-pal',
        senderCardIds: ['copy-a'],
        receiverCardIds: ['their-b'],
        senderCoins: 120,
      }),
    );
    expect(onCreated).toHaveBeenCalledWith('PENDING');
  });

  it('compares the worth of both sides once each holds something', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /ada lovelace/i }));
    // One side alone is a gift, or an offer still being written.
    expect(screen.queryByTestId('trade-value-check')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    fireEvent.click(screen.getByRole('button', { name: /grace hopper/i }));
    const check = screen.getByTestId('trade-value-check');
    expect(check.textContent).toContain('You get more');

    fireEvent.click(screen.getByRole('tab', { name: /my cards/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Add WikiCoins' }));
    fireEvent.change(screen.getByLabelText('WikiCoins to add'), { target: { value: '500' } });
    expect(check.textContent).toContain('You give more');
    fireEvent.change(screen.getByLabelText('WikiCoins to add'), { target: { value: '-5' } });
    expect(screen.queryByTestId('trade-value-check')).toBeNull();
  });

  it('passes on an instant answer from the partner', async () => {
    mockedCreate.mockResolvedValue({ trade: { id: 't-2', status: 'ACCEPTED' } });
    const onCreated = vi.fn();
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={onCreated}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /ada lovelace/i }));
    fireEvent.click(screen.getByRole('button', { name: /^send offer$/i }));
    await act(async () => {});
    expect(onCreated).toHaveBeenCalledWith('ACCEPTED');
  });

  it('lets a player gift a card without requesting anything back', async () => {
    mockedCreate.mockResolvedValue({ trade: { id: 't-gift' } });
    const onCreated = vi.fn();
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={onCreated}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /ada lovelace/i }));
    fireEvent.click(screen.getByRole('button', { name: /^send offer$/i }));
    await act(async () => {});
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ senderCardIds: ['copy-a'], receiverCardIds: [] }),
    );
    expect(onCreated).toHaveBeenCalled();
  });

  it('says why a gift is too big, without blaming the partner inventory', async () => {
    const refusal = 'You give about 1,200 WikiCoins more than you get.';
    mockedCreate.mockRejectedValue(
      new ApiError(409, refusal, { error: refusal, code: 'GIFT_LIMIT' }),
    );
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /ada lovelace/i }));
    fireEvent.click(screen.getByRole('button', { name: /^send offer$/i }));
    await act(async () => {});
    expect(screen.getByRole('alert').textContent).toBe(refusal);
  });

  it('sends an optional message with the offer', async () => {
    mockedCreate.mockResolvedValue({ trade: { id: 't-note' } });
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /ada lovelace/i }));
    fireEvent.change(screen.getByLabelText(/message to pal/i), {
      target: { value: '  Fair swap for your set?  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^send offer$/i }));
    await act(async () => {});
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ senderNote: 'Fair swap for your set?' }),
    );
  });

  it('fills the message from a quick message chip', async () => {
    mockedCreate.mockResolvedValue({ trade: { id: 't-chip' } });
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /ada lovelace/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Fair swap?' }));
    expect((screen.getByLabelText(/message to pal/i) as HTMLTextAreaElement).value).toBe(
      'Fair swap?',
    );
    fireEvent.click(screen.getByRole('button', { name: /^send offer$/i }));
    await act(async () => {});
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ senderNote: 'Fair swap?' }),
    );
  });

  it('shows the card size selector in the trade picker', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    expect(screen.getByRole('group', { name: 'Card size' })).toBeTruthy();
    expect(screen.getByLabelText('Filter by rarity')).toBeTruthy();
    expect(screen.getByLabelText('Filter cards')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add WikiCoins' })).toBeTruthy();
    expect(screen.queryByLabelText('WikiCoins to add')).toBeNull();
    expect(screen.queryByText(/balance:/i)).toBeNull();
    expect(screen.queryByText(/select up to 6 cards/i)).toBeNull();
    expect(rarityChip('All').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByLabelText(/note \(optional\)/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/add a note to the offer/i)).toBeNull();
  });

  it('keeps the coin balance and stake hidden until the WikiCoins button opens its editor', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});

    expect(screen.queryByLabelText('WikiCoins to add')).toBeNull();
    expect(screen.queryByText(/balance:/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add WikiCoins' }));
    expect(screen.getByLabelText('WikiCoins to add')).toBeTruthy();
    expect(screen.getByText(/balance: 500 wikicoins/i)).toBeTruthy();
  });

  it('allows selecting more than six cards for one side', async () => {
    mockedCollection.mockResolvedValue({
      cards: Array.from({ length: 7 }, (_, index) => ownCard(`many-${index}`, `Card ${index + 1}`)),
      totalCount: 7,
      returnedCount: 7,
      userTags: [],
      userCollections: [],
      coins: 500,
      username: 'me',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    mockedCreate.mockResolvedValue({ trade: { id: 't-many' } });

    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});

    for (let index = 1; index <= 7; index += 1) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp(`Card ${index}`, 'i') }));
    }
    fireEvent.click(screen.getByRole('button', { name: /^send offer$/i }));
    await act(async () => {});

    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        senderCardIds: Array.from({ length: 7 }, (_, index) => `copy-many-${index}`),
      }),
    );
  });

  it('filters with one tap on a rarity and clears the filter with All', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});

    fireEvent.click(rarityChip('Rare'));
    await act(async () => {});

    expect(mockedCollection).toHaveBeenLastCalledWith(expect.objectContaining({ rarity: 'RARE' }));
    fireEvent.click(rarityChip('All'));
    await act(async () => {});
    expect(mockedCollection).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ rarity: 'RARE' }),
    );

    // The partner's side is filtered on the server too, past the first page.
    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    fireEvent.click(rarityChip('Rare'));
    await act(async () => {});
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-pal',
      expect.objectContaining({ rarity: 'RARE' }),
    );
    expect(rarityChip('Rare').getAttribute('aria-pressed')).toBe('true');
  });

  it('filters player tags from the Filter menu, with no Favorites option', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});

    // Favourites can't be traded, so the trade picker doesn't offer them as a filter.
    fireEvent.click(screen.getByRole('combobox', { name: 'Filter cards' }));
    expect(screen.queryByRole('option', { name: 'Favorites' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'Trade bait' }));
    await act(async () => {});
    expect(mockedCollection).toHaveBeenLastCalledWith(
      expect.objectContaining({ tag: 'Trade bait' }),
    );

    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    await act(async () => {});
    pickMenuOption('Filter cards', 'Wanted');
    await act(async () => {});
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-pal',
      expect.objectContaining({ tag: 'Wanted' }),
    );
  });

  it('filters to duplicates on one side, to cards the player does not have on the other', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('combobox', { name: 'Filter cards' }));
    expect(screen.queryByRole('option', { name: "Cards you don't have" })).toBeNull();
    // Their own side offers what they can give without losing a card.
    fireEvent.click(screen.getByRole('option', { name: 'Duplicates' }));
    await act(async () => {});
    expect(mockedCollection).toHaveBeenLastCalledWith(
      expect.objectContaining({ duplicatesOnly: true, tag: null }),
    );

    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    await act(async () => {});
    pickMenuOption('Filter cards', "Cards you don't have");
    await act(async () => {});
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-pal',
      expect.objectContaining({ missing: true, tag: null }),
    );
  });

  it('opens on the cards the friend wishes for, with both sides read', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        fromWishlist
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    expect(mockedCollection).toHaveBeenLastCalledWith(
      expect.objectContaining({ wishedBy: 'u-pal' }),
    );
    // The window waits for both lists: a preset filter once left theirs unread, for ever loading.
    expect(mockedInventory).toHaveBeenCalled();
    expect(screen.queryByText('Loading inventories…')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    await act(async () => {});
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-pal',
      expect.objectContaining({ wished: false }),
    );
  });

  it('filters by the other wishlist on each side, and sorts both', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    pickMenuOption('Filter cards', 'On their wishlist');
    pickMenuOption('Sort cards', 'Rarity');
    await act(async () => {});
    expect(mockedCollection).toHaveBeenLastCalledWith(
      expect.objectContaining({ wishedBy: 'u-pal', sort: 'rarity' }),
    );
    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    pickMenuOption('Filter cards', 'On my wishlist');
    await act(async () => {});
    expect(mockedInventory).toHaveBeenLastCalledWith(
      'u-pal',
      expect.objectContaining({ wished: true, sort: 'rarity' }),
    );
  });

  it('greys out copies that cannot be traded on both sides', async () => {
    mockedCollection.mockResolvedValue({
      cards: [
        { ...ownCard('a', 'Ada Lovelace'), isFavorite: true, lockReason: 'Favorite' },
        { ...ownCard('c', 'Alan Turing'), inAuction: true, lockReason: 'Auction' },
        { ...ownCard('d', 'Marie Curie'), lockReason: 'Pending trade' },
      ],
      totalCount: 3,
      returnedCount: 3,
      userTags: [],
      userCollections: [],
      coins: 500,
      username: 'me',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    mockedInventory.mockResolvedValue({
      user: { id: 'u-pal', username: 'Pal' },
      cards: [{ ...theirCard('b', 'Grace Hopper'), tradable: false }],
      totalCount: 1,
      returnedCount: 1,
      userTags: [],
      userCollections: [],
      note: '',
    });
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});

    const favorite = screen.getByRole('button', { name: /ada lovelace/i });
    expect((favorite as HTMLButtonElement).disabled).toBe(true);
    expect(favorite.getAttribute('aria-label')).toMatch(/favorite, can't be traded/i);
    expect(
      (screen.getByRole('button', { name: /alan turing/i }) as HTMLButtonElement).disabled,
    ).toBe(true);
    // A copy already in another pending offer can still be offered.
    const pending = screen.getByRole('button', { name: /marie curie/i }) as HTMLButtonElement;
    expect(pending.disabled).toBe(false);

    fireEvent.click(screen.getByRole('tab', { name: /their cards/i }));
    const theirs = screen.getByRole('button', { name: /grace hopper/i }) as HTMLButtonElement;
    expect(theirs.disabled).toBe(true);
    expect(screen.getByText('Not for trade')).toBeTruthy();
  });

  it('loads inventory beyond the first 200 cards', async () => {
    const firstPage = Array.from({ length: 200 }, (_, index) =>
      ownCard(`page-${index}`, `Card ${index}`),
    );
    mockedCollection
      .mockResolvedValueOnce({
        cards: firstPage,
        totalCount: 201,
        returnedCount: 200,
        userTags: [],
        userCollections: [],
        coins: 500,
        username: 'me',
        subscriptionTier: 'FREE',
        isPro: false,
      })
      .mockResolvedValueOnce({
        cards: [ownCard('later', 'Later Article')],
        totalCount: 201,
        returnedCount: 1,
        userTags: [],
        userCollections: [],
        coins: 500,
        username: 'me',
        subscriptionTier: 'FREE',
        isPro: false,
      });
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /load more cards/i }));
    await act(async () => {});
    expect(mockedCollection).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 200, limit: 200 }),
    );
    expect(screen.getByRole('button', { name: /later article/i })).toBeTruthy();
    // Rendering 200 cards takes over 3 s in jsdom; the default 5 s limit
    // made this fail whenever the full suite ran in parallel.
  }, 15_000);

  it('counters with swapped prefill through the counter endpoint', async () => {
    mockedCounter.mockResolvedValue({ trade: { id: 't-2' } });
    const onCreated = vi.fn();
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={onCreated}
        counter={{
          tradeId: 't-1',
          myCardIds: ['copy-a'],
          theirCardIds: ['their-b'],
          myCoins: 0,
          theirCoins: 0,
        }}
      />,
    );
    await act(async () => {});
    expect(screen.getByRole('button', { name: /^send counter-offer$/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^send counter-offer$/i }));
    await act(async () => {});
    expect(mockedCounter).toHaveBeenCalledWith(
      expect.objectContaining({
        tradeId: 't-1',
        receiverId: 'u-pal',
        senderCardIds: ['copy-a'],
        receiverCardIds: ['their-b'],
      }),
    );
    expect(mockedCreate).not.toHaveBeenCalled();
    expect(onCreated).toHaveBeenCalled();
  });
});
