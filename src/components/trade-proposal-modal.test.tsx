// @vitest-environment jsdom
/**
 * components/trade-proposal-modal.test.tsx
 * ---------------------------------------------------------------------------
 * Two-tab offer editor: balance header, per-side pickers with coin stakes,
 * and propose vs counter-offer submission.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CollectionCard, PublicInventoryCard } from '@/lib/api-client';
import { TradeProposalModal } from './trade-proposal-modal';

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./player-provider', () => ({ usePlayer: () => ({ coins: 500 }) }));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('@/lib/api-client', () => ({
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

import { counterTrade, createTrade, getCollection, getPublicInventory } from '@/lib/api-client';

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
    userTags: [],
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
    userTags: [],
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
    expect(screen.getByRole('tab', { name: /pal's cards/i })).toBeTruthy();
    expect(screen.getByText(/500 wikicoins/i)).toBeTruthy();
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
    fireEvent.change(screen.getByLabelText(/add wikicoins/i), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('tab', { name: /pal's cards/i }));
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
    expect(onCreated).toHaveBeenCalled();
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
    expect(screen.getByRole('group', { name: 'Filter by rarity' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All', pressed: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rare', pressed: false })).toBeTruthy();
    expect(screen.queryByLabelText(/note \(optional\)/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/add a note to the offer/i)).toBeNull();
  });

  it('filters by one-tap rarity chips and clears the filter with All', async () => {
    render(
      <TradeProposalModal
        receiverId="u-pal"
        receiverUsername="Pal"
        onClose={() => {}}
        onCreated={() => {}}
      />,
    );
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Rare' }));
    await act(async () => {});

    expect(mockedCollection).toHaveBeenLastCalledWith(expect.objectContaining({ rarity: 'RARE' }));
    expect(screen.getByRole('button', { name: 'Rare', pressed: true })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await act(async () => {});
    expect(mockedCollection).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ rarity: 'RARE' }),
    );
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
  });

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
