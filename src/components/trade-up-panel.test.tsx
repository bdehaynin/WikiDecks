// @vitest-environment jsdom
/**
 * components/trade-up-panel.test.tsx
 * ---------------------------------------------------------------------------
 * Trade-up panel: the price list that picks the rarity, the per-tier counts,
 * and which copies the bulk buttons may take.
 */

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CollectionCard } from '@/lib/api-client';
import { TradeUpPanel } from './trade-up-panel';

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./wiki-card', () => ({ WikiCard: () => null }));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

const { allCards, friendsWant } = vi.hoisted(() => ({
  allCards: vi.fn(),
  friendsWant: vi.fn(),
}));

vi.mock('@/lib/api-client', () => ({
  getCollection: (query: { friendsWant?: boolean }) =>
    query.friendsWant ? friendsWant(query) : allCards(query),
  tradeUpBulkCraft: vi.fn(),
  tradeUpCraft: vi.fn(),
  errorMessage: (_cause: unknown, fallback: string) => fallback,
  answerLost: () => false,
  ApiError: class extends Error {},
}));

import { type getCollection, tradeUpBulkCraft, tradeUpCraft } from '@/lib/api-client';

const mockedCollection = allCards as unknown as ReturnType<typeof vi.mocked<typeof getCollection>>;
const mockedBulkCraft = vi.mocked(tradeUpBulkCraft);

function card(id: string, rarity: CollectionCard['rarity']): CollectionCard {
  return {
    id: `card-${id}`,
    userCardId: `copy-${id}`,
    wikiTitle: `Article ${id}`,
    displayTitle: `Article ${id}`,
    snippet: 'A real Wikipedia article.',
    imageUrl: null,
    rarity,
    rarityLabel: rarity,
    raritySlug: rarity.toLowerCase(),
    atk: 80,
    def: 127,
    power: 232,
    pageviews: 12_400,
    categories: ['Science'],
    pageUrl: `https://en.wikipedia.org/wiki/Article_${id}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    tags: [],
    inAuction: false,
    variant: { isFullArt: false, isShiny: false },
  };
}

beforeEach(() => {
  friendsWant.mockResolvedValue({ cards: [], totalCount: 0 });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TradeUpPanel prices', () => {
  it('offers nothing to trade on a Legendary-only shelf', async () => {
    mockedCollection.mockResolvedValue({
      cards: [card('a', 'LEGENDARY'), card('b', 'LEGENDARY')],
      totalCount: 2,
      returnedCount: 2,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    render(<TradeUpPanel />);
    await act(async () => {});
    // Legendary has no successor, so no row starts from it.
    expect(screen.queryByRole('button', { name: /^\d+ Legendary for/ })).toBeNull();
    expect((screen.getByRole('button', { name: 'Trade up' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('trades up on a Common shelf', async () => {
    mockedCollection.mockResolvedValue({
      cards: [
        card('a', 'COMMON'),
        card('b', 'COMMON'),
        card('c', 'COMMON'),
        card('d', 'COMMON'),
        card('e', 'COMMON'),
      ],
      totalCount: 5,
      returnedCount: 5,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    render(<TradeUpPanel />);
    await act(async () => {});
    expect(
      screen.getByRole('button', { name: '4 Common for 1 Uncommon, 5 available' }),
    ).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Trade up' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('publishes the per-tier price matrix', async () => {
    mockedCollection.mockResolvedValue({
      cards: [card('a', 'COMMON')],
      totalCount: 1,
      returnedCount: 1,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    render(<TradeUpPanel />);
    await act(async () => {});
    const rows = within(screen.getByRole('group', { name: 'Rarity to trade up' }))
      .getAllByRole('button')
      .map((row) => row.getAttribute('aria-label')?.split(',')[0]);
    expect(rows).toEqual([
      '4 Common for 1 Uncommon',
      '6 Uncommon for 1 Rare',
      '10 Rare for 1 Super Rare',
      '15 Super Rare for 1 Ultra Rare',
      '25 Ultra Rare for 1 Legendary',
    ]);
  });

  it('requires six copies on an Uncommon shelf', async () => {
    const pcs = Array.from({ length: 5 }, (_, index) => card(`p${index}`, 'PC'));
    mockedCollection.mockResolvedValue({
      cards: pcs,
      totalCount: 5,
      returnedCount: 5,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    render(<TradeUpPanel />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /^6 Uncommon .* 5 available/ }));
    expect((screen.getByRole('button', { name: /^Trade up$/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('requires ten copies on a Rare shelf', async () => {
    const rares = Array.from({ length: 9 }, (_, index) => card(`r${index}`, 'RARE'));
    mockedCollection.mockResolvedValue({
      cards: rares,
      totalCount: 9,
      returnedCount: 9,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    render(<TradeUpPanel />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /^10 Rare .* 9 available/ }));
    expect((screen.getByRole('button', { name: /^Trade up$/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe('TradeUpPanel reads the whole collection', () => {
  const page = (cards: CollectionCard[], totalCount: number) => ({
    cards,
    totalCount,
    filteredCount: totalCount,
    returnedCount: cards.length,
    userTags: [],
    userCollections: [],
    coins: 0,
    username: 'player',
    subscriptionTier: 'FREE' as const,
    isPro: false,
  });

  it('counts the Commons that sit past the first page', async () => {
    // Rarest first: a full first page of Rares, the Commons after it.
    const rares = Array.from({ length: 500 }, (_, index) => card(`r${index}`, 'RARE'));
    const commons = Array.from({ length: 5 }, (_, index) => card(`c${index}`, 'COMMON'));
    mockedCollection
      .mockResolvedValueOnce(page(rares, 505))
      .mockResolvedValueOnce(page(commons, 505));
    render(<TradeUpPanel />);
    await act(async () => {});

    expect(mockedCollection.mock.calls.map(([query]) => query?.offset)).toEqual([0, 500]);
    expect(screen.getByRole('button', { name: /^4 Common .* 5 available/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^10 Rare .* 500 available/ })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Trade up' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('stops at the last page instead of asking again', async () => {
    mockedCollection.mockResolvedValue(page([card('a', 'COMMON')], 1));
    render(<TradeUpPanel />);
    await act(async () => {});
    expect(mockedCollection).toHaveBeenCalledTimes(1);
  });
});

describe('TradeUpPanel non-favorites sweep', () => {
  const shelf = (cards: CollectionCard[]) => ({
    cards,
    totalCount: cards.length,
    filteredCount: cards.length,
    returnedCount: cards.length,
    userTags: [],
    userCollections: [],
    coins: 0,
    username: 'player',
    subscriptionTier: 'FREE' as const,
    isPro: false,
  });
  const copy = (base: CollectionCard, copyId: string, extra: Partial<CollectionCard> = {}) => ({
    ...base,
    userCardId: copyId,
    ...extra,
  });

  it('spends duplicates before only copies in a single trade-up', async () => {
    const twin = card('z', 'COMMON');
    mockedCollection.mockResolvedValue(
      shelf([
        card('a', 'COMMON'),
        card('b', 'COMMON'),
        copy(twin, 'z-1'),
        copy(twin, 'z-2'),
        copy(twin, 'z-3'),
        copy(twin, 'z-4'),
      ]),
    );
    vi.mocked(tradeUpCraft).mockRejectedValue(new Error('stop here'));
    render(<TradeUpPanel />);
    await act(async () => {});

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up' }));
    });
    // Three spare copies of z, then the first only copy fills the price: ask first.
    expect(tradeUpCraft).not.toHaveBeenCalled();
    expect(screen.getByText(/your only copy, so it will leave your collection/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up 4 cards' }));
    });
    expect(tradeUpCraft).toHaveBeenCalledWith(['z-2', 'z-3', 'z-4', 'copy-a']);
  });

  it('keeps shiny and showcase copies out of the duplicates', async () => {
    const twin = card('z', 'COMMON');
    mockedCollection.mockResolvedValue(
      shelf([
        ...['z-1', 'z-2', 'z-3', 'z-4'].map((id) => copy(twin, id)),
        { ...copy(twin, 'z-shiny'), variant: { isFullArt: false, isShiny: true } },
        { ...copy(twin, 'z-pinned'), inShowcase: true },
      ]),
    );
    mockedBulkCraft.mockResolvedValue({ craftCount: 1, consumedCount: 4, crafts: [] } as never);
    render(<TradeUpPanel />);
    await act(async () => {});
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up all duplicates (4)' }));
    });
    expect(mockedBulkCraft).toHaveBeenCalledWith(['z-1', 'z-2', 'z-3', 'z-4']);
  });

  it('asks before trading away cards the player owns only once', async () => {
    mockedCollection.mockResolvedValue(
      shelf([card('a', 'COMMON'), card('b', 'COMMON'), card('c', 'COMMON'), card('d', 'COMMON')]),
    );
    render(<TradeUpPanel />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Trade up all non-favorites (4)' }));
    expect(screen.getByRole('dialog', { name: 'Trade up your non-favorites?' })).toBeTruthy();
    expect(screen.getByText(/This trades 4 Common copies for 1 Uncommon card\./)).toBeTruthy();
    expect(screen.getByText(/4 of these cards are your only copy/)).toBeTruthy();
    expect(mockedBulkCraft).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockedBulkCraft).not.toHaveBeenCalled();
  });

  it('takes the cards friends want last, and says so', async () => {
    const cards = ['a', 'b', 'c', 'd', 'e'].map((id) => card(id, 'COMMON'));
    mockedCollection.mockResolvedValue(shelf(cards));
    friendsWant.mockResolvedValue(shelf([cards[0]!]));
    vi.mocked(tradeUpCraft).mockRejectedValue(new Error('stop here'));
    render(<TradeUpPanel />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Trade up' }));
    expect(screen.queryByText(/A friend wants/)).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up 4 cards' }));
    });
    expect(tradeUpCraft).toHaveBeenCalledWith(['copy-b', 'copy-c', 'copy-d', 'copy-e']);

    cleanup();
    mockedCollection.mockResolvedValue(shelf(cards.slice(0, 4)));
    render(<TradeUpPanel />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Trade up' }));
    expect(screen.getByText('A friend wants 1 of these cards.')).toBeTruthy();
  });

  it('trades up once the player confirms', async () => {
    mockedCollection.mockResolvedValue(
      shelf([card('a', 'COMMON'), card('b', 'COMMON'), card('c', 'COMMON'), card('d', 'COMMON')]),
    );
    mockedBulkCraft.mockResolvedValue({ craftCount: 1, consumedCount: 4, crafts: [] } as never);
    render(<TradeUpPanel />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Trade up all non-favorites (4)' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up 4 cards' }));
    });
    expect(mockedBulkCraft).toHaveBeenCalledWith(['copy-a', 'copy-b', 'copy-c', 'copy-d']);
  });

  it('never offers favorites or copies held by a trade or battle', async () => {
    const base = card('a', 'COMMON');
    mockedCollection.mockResolvedValue(
      shelf([
        copy(base, 'copy-1', { isFavorite: true }),
        copy(base, 'copy-2', { lockReason: 'IN_TRADE' }),
        copy(base, 'copy-3'),
        copy(base, 'copy-4'),
        copy(base, 'copy-5'),
        copy(base, 'copy-6'),
      ]),
    );
    mockedBulkCraft.mockResolvedValue({ craftCount: 1, consumedCount: 4, crafts: [] } as never);
    render(<TradeUpPanel />);
    await act(async () => {});

    expect(screen.getByRole('button', { name: /^4 Common .* 4 available/ })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up all duplicates (4)' }));
    });
    expect(mockedBulkCraft).toHaveBeenCalledWith(['copy-3', 'copy-4', 'copy-5', 'copy-6']);
  });

  it('skips the question when a copy of every card stays', async () => {
    const base = card('a', 'COMMON');
    mockedCollection.mockResolvedValue(
      shelf([
        copy(base, 'copy-1'),
        copy(base, 'copy-2'),
        copy(base, 'copy-3'),
        copy(base, 'copy-4'),
        copy(base, 'copy-5', { isFavorite: true }),
      ]),
    );
    mockedBulkCraft.mockResolvedValue({ craftCount: 1, consumedCount: 4, crafts: [] } as never);
    render(<TradeUpPanel />);
    await act(async () => {});

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up all non-favorites (4)' }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockedBulkCraft).toHaveBeenCalledWith(['copy-1', 'copy-2', 'copy-3', 'copy-4']);
  });
});

describe('TradeUpPanel after a trade-up', () => {
  const twin = card('z', 'COMMON');
  const eight = Array.from({ length: 8 }, (_, i) => ({ ...twin, userCardId: `z-${i}` }));

  async function tradeOnce(userCardId?: string) {
    mockedCollection.mockResolvedValue({
      cards: eight,
      totalCount: 8,
      returnedCount: 8,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    vi.mocked(tradeUpCraft).mockResolvedValue({
      reward: { ...card('won', 'PC'), pageUrl: '', userCardId, newToCollection: true },
      consumedCount: 4,
      inheritedTag: null,
    } as never);
    render(<TradeUpPanel />);
    await act(async () => {});
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up' }));
    });
  }

  it('counts the used and the new copies without reading the collection again', async () => {
    await tradeOnce('won-1');
    expect(mockedCollection).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /^4 Common .* 4 available/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^6 Uncommon .* 1 available/ })).toBeTruthy();
  });

  it('reads it again when the answer does not name the new copy', async () => {
    await tradeOnce();
    expect(mockedCollection).toHaveBeenCalledTimes(2);
  });
});

describe('TradeUpPanel as a page', () => {
  it('sends a player with no cards to the packs', async () => {
    mockedCollection.mockResolvedValue({
      cards: [],
      totalCount: 0,
      returnedCount: 0,
      userTags: [],
      userCollections: [],
      coins: 0,
      username: 'player',
      subscriptionTier: 'FREE',
      isPro: false,
    });
    render(<TradeUpPanel />);
    await act(async () => {});
    expect(screen.getByRole('link', { name: 'Open packs' }).getAttribute('href')).toBe('/pack');
  });

  it('does not call a failed load an empty collection', async () => {
    mockedCollection.mockRejectedValue(new Error('offline'));
    render(<TradeUpPanel />);
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('No cards to trade up yet')).toBeNull();
  });
});
