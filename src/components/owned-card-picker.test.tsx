// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/api-client', () => ({
  getCollection: vi.fn(),
  errorMessage: (_cause: unknown, message: string) => message,
}));
vi.mock('./wiki-card', () => ({
  WikiCard: ({ card, onSelect }: { card: { displayTitle: string }; onSelect: () => void }) => (
    <button onClick={onSelect}>{card.displayTitle}</button>
  ),
}));
import { getCollection, type CollectionCard, type CollectionResponse } from '@/lib/api-client';
import { OwnedCardPicker } from './owned-card-picker';
const collection = vi.mocked(getCollection);
const card = (id: string, extra: Partial<CollectionCard> = {}) =>
  ({
    userCardId: id,
    displayTitle: id,
    isFavorite: false,
    inAuction: false,
    tags: [],
    ...extra,
  }) as CollectionCard;
const result = (cards: CollectionCard[], total = cards.length) =>
  ({ cards, userTags: ['Space'], totalCount: total, filteredCount: total }) as CollectionResponse;
/** Opens a styled dropdown and taps one of its options. */
function pick(control: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: control }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}
const rarityChip = (name: string) =>
  within(screen.getByRole('group', { name: 'Rarity filter' })).getByRole('button', { name });
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  collection.mockResolvedValue(result([card('Alpha')]));
});
describe('shared owned-card picker', () => {
  it('selects only the clicked exact copy', async () => {
    const select = vi.fn();
    render(<OwnedCardPicker onClose={() => {}} onSelect={select} />);
    expect(select).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Alpha' }));
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ userCardId: 'Alpha' }));
  });
  it('filters through the server and resets pagination', async () => {
    render(<OwnedCardPicker onClose={() => {}} onSelect={() => {}} />);
    await screen.findByText('Alpha');
    fireEvent.click(rarityChip('Rare'));
    await waitFor(() =>
      expect(collection).toHaveBeenLastCalledWith(
        expect.objectContaining({ rarity: 'RARE', offset: 0 }),
      ),
    );
    pick('Filter cards', 'Space');
    await waitFor(() =>
      expect(collection).toHaveBeenLastCalledWith(expect.objectContaining({ tag: 'Space' })),
    );
    fireEvent.change(screen.getByLabelText('Search your cards'), { target: { value: 'Planet' } });
    await waitFor(() =>
      expect(collection).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'Planet' })),
    );
  });
  it('sends a chosen tier alone when only Rare or higher cards are allowed', async () => {
    collection.mockResolvedValue(
      result([
        card('Rare', { rarity: 'RARE' }),
        card('Legend', { rarity: 'LEGENDARY' }),
        card('Plain', { rarity: 'COMMON' }),
      ]),
    );
    render(<OwnedCardPicker rareOrHigher onClose={() => {}} onSelect={() => {}} />);
    await screen.findByRole('button', { name: 'Legend' });
    expect(collection).toHaveBeenLastCalledWith(
      expect.objectContaining({
        rarity: null,
        rarities: ['RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'],
      }),
    );
    expect(screen.queryByRole('button', { name: 'Plain' })).toBeNull();
    fireEvent.click(rarityChip('Rare'));
    await waitFor(() =>
      expect(collection).toHaveBeenLastCalledWith(
        expect.objectContaining({ rarity: 'RARE', rarities: undefined }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Legend' })).toBeNull());
    expect(screen.getAllByRole('button', { name: 'Rare' })).toHaveLength(2); // chip and card
    expect(screen.queryByRole('button', { name: 'Common' })).toBeNull();
  });
  it('appends later pages rather than limiting selection to the first page', async () => {
    collection
      .mockResolvedValueOnce(result([card('Alpha')], 2))
      .mockResolvedValueOnce(result([card('Beta')], 2));
    render(<OwnedCardPicker onClose={() => {}} onSelect={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Load more cards' }));
    await screen.findByText('Beta');
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(collection).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 1 }));
  });
  it('hides protected or listed copies for sales, and excludes other showcase slots', async () => {
    collection.mockResolvedValue(
      result([
        card('Favorite', { isFavorite: true }),
        card('Listed', { inAuction: true }),
        card('Featured'),
        card('Free'),
      ]),
    );
    render(
      <OwnedCardPicker
        forSale
        excludedIds={new Set(['Featured'])}
        onClose={() => {}}
        onSelect={() => {}}
      />,
    );
    await screen.findByText('Free');
    for (const name of ['Favorite', 'Listed', 'Featured'])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });
  it('filters to duplicates when selling, where favorites are never offered', async () => {
    render(<OwnedCardPicker forSale onClose={() => {}} onSelect={() => {}} />);
    await screen.findByText('Alpha');
    pick('Filter cards', 'Duplicates');
    await waitFor(() =>
      expect(collection).toHaveBeenLastCalledWith(
        expect.objectContaining({ duplicatesOnly: true, favoritesOnly: false }),
      ),
    );
    fireEvent.click(screen.getByRole('combobox', { name: 'Filter cards' }));
    expect(screen.queryByRole('option', { name: 'Favorites' })).toBeNull();
  });
  it('sorts by attack or defense for a deck only', async () => {
    const { unmount } = render(<OwnedCardPicker battle onClose={() => {}} onSelect={() => {}} />);
    await screen.findByText('Alpha');
    pick('Sort cards', 'Defense');
    await waitFor(() =>
      expect(collection).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'defense' })),
    );
    unmount();
    render(<OwnedCardPicker forSale onClose={() => {}} onSelect={() => {}} />);
    await screen.findByText('Alpha');
    fireEvent.click(screen.getByRole('combobox', { name: 'Sort cards' }));
    expect(screen.queryByRole('option', { name: 'Defense' })).toBeNull();
  });
  it('clears a slot only when requested', async () => {
    const clear = vi.fn();
    render(<OwnedCardPicker onClear={clear} onClose={() => {}} onSelect={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear this slot' }));
    expect(clear).toHaveBeenCalledTimes(1);
  });
  it('stacks duplicate copies when selling and shows how many you own', async () => {
    collection.mockResolvedValue(
      result([
        card('copy-1', { id: 'einstein', displayTitle: 'Einstein' }),
        card('copy-2', { id: 'einstein', displayTitle: 'Einstein' }),
        card('copy-3', { id: 'einstein', displayTitle: 'Einstein' }),
        card('solo', { id: 'turing', displayTitle: 'Turing' }),
      ]),
    );
    const select = vi.fn();
    render(<OwnedCardPicker forSale onClose={() => {}} onSelect={select} />);
    const stack = await screen.findByRole('button', { name: 'Einstein' });
    expect(screen.getAllByRole('button', { name: 'Einstein' })).toHaveLength(1);
    expect(screen.getAllByTestId('copy-count').map((badge) => badge.textContent)).toEqual(['3']);
    fireEvent.click(stack);
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ userCardId: 'copy-1' }));
  });

  it('shows one tile an article, without a count, for a photo or a cover', async () => {
    collection.mockResolvedValue(
      result([
        card('a', { id: 'x', displayTitle: 'Same' }),
        card('b', { id: 'x', displayTitle: 'Same' }),
      ]),
    );
    render(<OwnedCardPicker byArticle onClose={() => {}} onSelect={() => {}} />);
    await screen.findByRole('button', { name: 'Same' });
    expect(screen.getAllByRole('button', { name: 'Same' })).toHaveLength(1);
    expect(screen.queryByTestId('copy-count')).toBeNull();
  });

  it('keeps every copy separate outside of selling and offers card sizes', async () => {
    collection.mockResolvedValue(
      result([
        card('a', { id: 'x', displayTitle: 'Same' }),
        card('b', { id: 'x', displayTitle: 'Same' }),
      ]),
    );
    render(<OwnedCardPicker onClose={() => {}} onSelect={() => {}} />);
    await screen.findAllByRole('button', { name: 'Same' });
    expect(screen.getAllByRole('button', { name: 'Same' })).toHaveLength(2);
    expect(screen.queryByTestId('copy-count')).toBeNull();
    expect(screen.getByRole('group', { name: 'Card size' })).toBeTruthy();
  });
});
