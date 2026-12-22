// @vitest-environment jsdom
/**
 * components/trade-up-panel.test.tsx
 * ---------------------------------------------------------------------------
 * Trade-up panel: the Legendary ceiling guardrail. Legendary cards have no
 * successor, so a Legendary-only shelf shows the ceiling notice instead of
 * a craftable selector; a Common shelf shows the craft line.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CollectionCard } from '@/lib/api-client';
import { TradeUpPanel } from './trade-up-panel';

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));

vi.mock('next/image', () => ({
  default: ({ src, alt, ...rest }: { src: string; alt: string; [key: string]: unknown }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} {...rest} />
  ),
}));

vi.mock('@/lib/api-client', () => ({ getCollection: vi.fn(), tradeUpBulkCraft: vi.fn() }));

import { getCollection, tradeUpBulkCraft } from '@/lib/api-client';

const mockedCollection = vi.mocked(getCollection);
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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TradeUpPanel Legendary ceiling', () => {
  it('explains the ceiling on a Legendary-only shelf', async () => {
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
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});
    expect(screen.getByRole('note').textContent).toMatch(/cannot be fused further/i);
    // Legendary has no successor chip.
    expect(screen.queryByRole('button', { name: /Legendary \(\d+\)/ })).toBeNull();
  });

  it('offers the craft line on a Common shelf', async () => {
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
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.getByRole('button', { name: /^Trade up$/ })).toBeTruthy();
    expect(screen.getByText(/Crafting 4 Common → 1 Uncommon/)).toBeTruthy();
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
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});
    const matrix = screen.getByTestId('trade-up-requirements').textContent ?? '';
    expect(matrix).toContain('4 Common copies');
    expect(matrix).toContain('1 Uncommon');
    expect(matrix).toContain('6 Uncommon copies');
    expect(matrix).toContain('1 Rare');
    expect(matrix).toContain('10 Rare copies');
    expect(matrix).toContain('1 Super Rare');
    expect(matrix).toContain('15 Super Rare copies');
    expect(matrix).toContain('1 Ultra Rare');
    expect(matrix).toContain('25 Ultra Rare copies');
    expect(matrix).toContain('1 Legendary');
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
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Uncommon \(5\)/ }));
    expect(screen.getByText(/Need 1 more Uncommon \(6 per craft/i)).toBeTruthy();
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
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Rare \(9\)/ }));
    expect(screen.getByText(/Need 1 more Rare \(10 per craft/i)).toBeTruthy();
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
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});

    expect(mockedCollection.mock.calls.map(([query]) => query?.offset)).toEqual([0, 500]);
    expect(screen.getByRole('button', { name: 'Common (5)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rare (500)' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Trade up' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('stops at the last page instead of asking again', async () => {
    mockedCollection.mockResolvedValue(page([card('a', 'COMMON')], 1));
    render(<TradeUpPanel onCrafted={() => {}} />);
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

  it('asks before trading away cards the player owns only once', async () => {
    mockedCollection.mockResolvedValue(
      shelf([card('a', 'COMMON'), card('b', 'COMMON'), card('c', 'COMMON'), card('d', 'COMMON')]),
    );
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Trade up non-favorites (4)' }));
    expect(screen.getByRole('dialog', { name: 'Trade up your non-favorites?' })).toBeTruthy();
    expect(screen.getByText(/This trades 4 Common copies for 1 Uncommon card\./)).toBeTruthy();
    expect(screen.getByText(/4 of these cards are your only copy/)).toBeTruthy();
    expect(mockedBulkCraft).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockedBulkCraft).not.toHaveBeenCalled();
  });

  it('trades up once the player confirms', async () => {
    mockedCollection.mockResolvedValue(
      shelf([card('a', 'COMMON'), card('b', 'COMMON'), card('c', 'COMMON'), card('d', 'COMMON')]),
    );
    mockedBulkCraft.mockResolvedValue({ craftCount: 1, consumedCount: 4, crafts: [] } as never);
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});

    fireEvent.click(screen.getByRole('button', { name: 'Trade up non-favorites (4)' }));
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
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});

    expect(screen.getByRole('button', { name: 'Common (4)' })).toBeTruthy();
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
    render(<TradeUpPanel onCrafted={() => {}} />);
    await act(async () => {});

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trade up non-favorites (4)' }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockedBulkCraft).toHaveBeenCalledWith(['copy-1', 'copy-2', 'copy-3', 'copy-4']);
  });
});
