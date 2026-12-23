// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  listBattleDecks: vi.fn(),
  saveBattleDeck: vi.fn(),
  deleteBattleDeck: vi.fn(),
}));
vi.mock('@/lib/api-client', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...api,
}));

import { SavedDecks, type DeckCard } from '@/components/saved-decks';

const card = (id: string, unavailable: string | null = null) => ({
  userCardId: id,
  id: `card-${id}`,
  displayTitle: `Card ${id}`,
  imageUrl: null,
  rarity: 'RARE' as const,
  atk: 1,
  def: 2,
  unavailable,
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('SavedDecks', () => {
  it('loads the available cards of a deck and says what is missing', async () => {
    api.listBattleDecks.mockResolvedValue({
      limit: 10,
      decks: [
        {
          id: 'd1',
          name: 'Space',
          cards: [card('a'), card('b', 'Auction')],
          missing: 1,
          updatedAt: '',
        },
      ],
    });
    const onLoad = vi.fn();
    render(<SavedDecks deck={[]} onLoad={onLoad} />);
    expect(await screen.findByText('Space')).toBeTruthy();
    expect(screen.getByText('1/3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Load Space/ }));
    expect(onLoad).toHaveBeenCalledWith(
      [card('a')],
      expect.stringMatching(/^2 cards from this deck are not available/),
    );
  });

  it('saves the three chosen cards under a name', async () => {
    api.listBattleDecks.mockResolvedValue({ limit: 10, decks: [] });
    api.saveBattleDeck.mockResolvedValue({ deck: { id: 'd1', name: 'Deck 1' } });
    const deck: DeckCard[] = [card('a'), card('b'), card('c')];
    render(<SavedDecks deck={deck} onLoad={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Save these three' }));
    fireEvent.change(screen.getByLabelText('Deck name'), { target: { value: 'History' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.saveBattleDeck).toHaveBeenCalledWith('History', ['a', 'b', 'c']),
    );
    expect(await screen.findByText('Saved “History”.')).toBeTruthy();
  });

  it('suggests an unused name and asks before replacing a deck', async () => {
    api.listBattleDecks.mockResolvedValue({
      limit: 10,
      decks: [{ id: 'd2', name: 'Deck 2', cards: [card('x')], missing: 0, updatedAt: '' }],
    });
    api.saveBattleDeck.mockResolvedValue({ deck: { id: 'd2', name: 'Deck 2' } });
    render(<SavedDecks deck={[card('a'), card('b'), card('c')]} onLoad={vi.fn()} />);
    await screen.findByText('Deck 2');
    fireEvent.click(screen.getByRole('button', { name: 'Save these three' }));
    const field = screen.getByLabelText<HTMLInputElement>('Deck name');
    expect(field.value).toBe('Deck 1');
    fireEvent.change(field, { target: { value: 'Deck 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(api.saveBattleDeck).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(api.saveBattleDeck).toHaveBeenCalledWith('Deck 2', ['a', 'b', 'c']));
  });

  it('deletes a deck', async () => {
    api.listBattleDecks.mockResolvedValue({
      limit: 10,
      decks: [{ id: 'd1', name: 'Old', cards: [card('a')], missing: 0, updatedAt: '' }],
    });
    api.deleteBattleDeck.mockResolvedValue({ deleted: 'd1' });
    render(<SavedDecks deck={[]} onLoad={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Old' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Old')).toBeNull());
    expect(api.deleteBattleDeck).toHaveBeenCalledWith('d1');
  });
});
