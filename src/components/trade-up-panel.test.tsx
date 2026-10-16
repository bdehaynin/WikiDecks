// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollectionCard, CollectionResponse } from '@/lib/api-client';
import { getCollection, tradeUpCraft, tradeUpBulkCraft } from '@/lib/api-client';
import { TradeUpPanel } from './trade-up-panel';

vi.mock('./toast-provider', () => ({ useToast: () => ({ notify: vi.fn() }) }));
vi.mock('./wiki-card', () => ({
  WikiCard: ({ card }: { card: CollectionCard }) => <div>{card.displayTitle}</div>,
}));
vi.mock('@/lib/api-client', () => ({
  getCollection: vi.fn(),
  tradeUpCraft: vi.fn(),
  tradeUpBulkCraft: vi.fn(),
  errorMessage: (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
}));
const mockedCollection = vi.mocked(getCollection);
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

function payload(cards: CollectionCard[], total = cards.length): CollectionResponse {
  return {
    cards,
    totalCount: total,
    filteredCount: total,
    returnedCount: cards.length,
    userTags: [],
    userCollections: [],
    coins: 0,
    username: 'player',
    subscriptionTier: 'FREE',
    isPro: false,
  };
}
const commons = () => ['a', 'b', 'c', 'd', 'e'].map((id) => card(id, 'COMMON'));
const reward = { ...card('reward', 'PC'), extract: '' };
beforeEach(() => {
  vi.resetAllMocks();
  mockedCollection.mockResolvedValue(payload(commons()));
});
afterEach(() => cleanup());
async function open() {
  const onCrafted = vi.fn();
  render(<TradeUpPanel onCrafted={onCrafted} />);
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Choose cards' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  return onCrafted;
}
function chooseFour() {
  fireEvent.click(screen.getByRole('button', { name: 'Choose cards' }));
  for (const id of ['a', 'b', 'c', 'd'])
    fireEvent.click(screen.getByRole('checkbox', { name: `Select Article ${id}` }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
}

describe('explicit trade-up selection', () => {
  it('cannot exchange cards until the player selects the exact required copies', async () => {
    await open();
    const trade = screen.getByRole('button', { name: /^Trade up$/ }) as HTMLButtonElement;
    expect(trade.disabled).toBe(true);
    fireEvent.click(trade);
    expect(tradeUpCraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Choose cards' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Article a' }));
    expect(trade.disabled).toBe(true);
    for (const id of ['b', 'c', 'd'])
      fireEvent.click(screen.getByRole('checkbox', { name: `Select Article ${id}` }));
    expect(
      (screen.getByRole('checkbox', { name: 'Select Article e' }) as HTMLInputElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(trade.disabled).toBe(false);
    fireEvent.click(trade);
    const review = screen.getByRole('dialog', { name: 'Confirm trade-up' });
    expect(within(review).getByRole('list', { name: 'Cards to exchange' }).textContent).toBe(
      'Article aArticle bArticle cArticle d',
    );
    expect(tradeUpCraft).not.toHaveBeenCalled();
    fireEvent.click(within(review).getByRole('button', { name: 'Cancel' }));
    expect(tradeUpCraft).not.toHaveBeenCalled();
  });
  it('exchanges only the reviewed cards, reloads inventory and clears the stale selection', async () => {
    const onCrafted = await open();
    chooseFour();
    vi.mocked(tradeUpCraft).mockResolvedValue({ reward, consumedCount: 4, inheritedTag: null });
    mockedCollection.mockResolvedValue(payload([card('e', 'COMMON')]));
    fireEvent.click(screen.getByRole('button', { name: /^Trade up$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm trade-up' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(tradeUpCraft).toHaveBeenCalledExactlyOnceWith(['copy-a', 'copy-b', 'copy-c', 'copy-d']);
    expect(mockedCollection).toHaveBeenCalledTimes(2);
    expect(onCrafted).toHaveBeenCalledOnce();
    expect((screen.getByRole('button', { name: /^Trade up$/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Choose cards' }));
    expect(screen.queryByRole('checkbox', { name: 'Select Article a' })).toBeNull();
  });
  it('refreshes stale inventory after an error without retaining consumed IDs', async () => {
    await open();
    chooseFour();
    vi.mocked(tradeUpCraft).mockRejectedValue(
      new Error('Your collection has changed. Choose your cards again.'),
    );
    mockedCollection.mockResolvedValue(payload([]));
    fireEvent.click(screen.getByRole('button', { name: /^Trade up$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm trade-up' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('alert').textContent).toMatch(/collection has changed/);
    expect((screen.getByRole('button', { name: /^Trade up$/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
  it('prevents double submission and blocks other exchanges while awaiting the reward', async () => {
    await open();
    chooseFour();
    let complete!: (value: Awaited<ReturnType<typeof tradeUpCraft>>) => void;
    vi.mocked(tradeUpCraft).mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Trade up$/ }));
    const confirm = screen.getByRole('button', { name: 'Confirm trade-up' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(tradeUpCraft).toHaveBeenCalledOnce();
    expect(
      (screen.getByRole('button', { name: /Review non-favorites/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await act(async () => complete({ reward, consumedCount: 4, inheritedTag: null }));
  });
  it('excludes favorites and all locked copies from manual and batch selection', async () => {
    mockedCollection.mockResolvedValue(
      payload([
        ...commons(),
        { ...card('fav', 'COMMON'), isFavorite: true },
        { ...card('trade', 'COMMON'), lockReason: 'IN_TRADE' },
        { ...card('battle', 'COMMON'), lockReason: 'IN_BATTLE' },
        { ...card('auction', 'COMMON'), inAuction: true },
      ]),
    );
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Choose cards' }));
    expect(screen.getAllByRole('checkbox')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    fireEvent.click(screen.getByRole('button', { name: /Review non-favorites/ }));
    const list = screen.getByRole('list', { name: 'Cards to exchange' });
    expect(list.textContent).not.toMatch(/fav|trade|battle|auction/);
    expect(tradeUpBulkCraft).not.toHaveBeenCalled();
  });
  it('loads further pages within the chosen rarity instead of hiding large collections', async () => {
    const first = Array.from({ length: 60 }, (_, i) => card(`a${i}`, 'COMMON'));
    mockedCollection
      .mockResolvedValueOnce(payload(first, 61))
      .mockResolvedValueOnce(payload([card('last', 'COMMON')], 61));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Choose cards' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load more cards' }));
    await screen.findByRole('checkbox', { name: 'Select Article last' });
    expect(mockedCollection).toHaveBeenLastCalledWith({
      rarity: 'COMMON',
      limit: 60,
      offset: 60,
      sort: 'name',
    });
  });
  it('shows the tier rates and clears selection when switching rarity', async () => {
    await open();
    chooseFour();
    expect(screen.getByTestId('trade-up-requirements').textContent).toContain('6 Uncommon copies');
    mockedCollection.mockResolvedValue(payload([card('p', 'PC')]));
    fireEvent.click(screen.getByRole('button', { name: 'Uncommon' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('0 of 6 Uncommon cards selected'),
    );
    expect(mockedCollection).toHaveBeenLastCalledWith({
      rarity: 'PC',
      limit: 60,
      offset: 0,
      sort: 'name',
    });
  });
});
