// @vitest-environment jsdom
/**
 * components/search-palette.test.tsx
 * ---------------------------------------------------------------------------
 * Global command-menu search: opens anywhere, combines people/cards/
 * collections, keyboard navigates, Enter goes, Esc closes.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OPEN_SEARCH_EVENT, SearchPalette } from './search-palette';

const pushed: string[] = [];

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: (url: string) => void pushed.push(url) }),
}));

vi.mock('@/lib/api-client', () => ({
  searchPlayers: vi.fn(),
  getCatalogue: vi.fn(),
  listCollectionSets: vi.fn(),
}));

import { getCatalogue, listCollectionSets, searchPlayers } from '@/lib/api-client';

const mockedPlayers = vi.mocked(searchPlayers);
const mockedCatalogue = vi.mocked(getCatalogue);
const mockedSets = vi.mocked(listCollectionSets);

function openPalette() {
  render(<SearchPalette />);
  act(() => {
    window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  pushed.length = 0;
  mockedPlayers.mockResolvedValue({ players: [] });
  mockedCatalogue.mockResolvedValue({
    cards: [],
    totalCount: 0,
    returnedCount: 0,
    countByRarity: {},
    suggestions: [],
  });
  mockedSets.mockResolvedValue({ sets: [] });
});

afterEach(() => {
  cleanup();
});

describe('SearchPalette', () => {
  it('stays hidden until opened', () => {
    render(<SearchPalette />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('combines people, cards and collections for a query', async () => {
    mockedPlayers.mockResolvedValue({
      players: [
        {
          id: 'u-alice',
          username: 'Alice',
          avatar: null,
          avatarCard: null,
          cards: 41,
          relationship: 'none',
        },
      ],
    });
    mockedCatalogue.mockResolvedValue({
      cards: [
        {
          id: 'card-1',
          wikiTitle: 'Alice in Wonderland',
          displayTitle: 'Alice in Wonderland',
          snippet: 'A novel.',
          imageUrl: null,
          rarity: 'RARE',
          rarityLabel: 'Rare',
          raritySlug: 'rare',
          atk: 80,
          def: 127,
          power: 232,
          pageviews: 900,
          categories: ['Computing'],
          pageUrl: 'https://en.wikipedia.org/wiki/Alice_in_Wonderland',
        },
      ],
      totalCount: 1,
      returnedCount: 1,
      countByRarity: {},
      suggestions: [],
    });
    mockedSets.mockResolvedValue({
      sets: [
        {
          category: 'Alice literature',
          theme: 'Culture',
          rewardTitle: 'Story Seeker',
          description: 'Articles about Alice in fiction.',
          targetCount: 20,
          difficultyTier: 'Medium',
          owned: 2,
          total: 9,
          percent: 22,
          complete: false,
          reward: 200,
          claimed: false,
          claimedAt: null,
          rarities: ['COMMON'],
          wishlisted: 0,
        },
      ],
    });
    openPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'alice' } });
    expect(await screen.findByText('Alice')).toBeTruthy();
    expect(await screen.findByText('Alice in Wonderland')).toBeTruthy();
    expect(await screen.findByText('Alice literature')).toBeTruthy();
    // Cards lead, but a player whose whole name was typed comes before them.
    const names = () =>
      screen.getAllByRole('option').map((row) => row.querySelector('.text-ink')?.textContent);
    expect(names()).toEqual(['Alice', 'Alice in Wonderland', 'Alice literature']);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ali' } });
    await vi.waitFor(() =>
      expect(names()).toEqual(['Alice in Wonderland', 'Alice', 'Alice literature']),
    );
  });

  it('names the chosen suggestion to screen readers and keeps Tab inside', async () => {
    const set = (category: string) =>
      ({ category, owned: 1, total: 9 }) as Awaited<
        ReturnType<typeof listCollectionSets>
      >['sets'][number];
    mockedSets.mockResolvedValue({ sets: [set('Roman history'), set('Roman roads')] });
    openPalette();
    const field = screen.getByRole('combobox');
    expect(field.getAttribute('aria-controls')).toBeNull();
    fireEvent.change(field, { target: { value: 'roman' } });
    const chosen = () =>
      document.getElementById(field.getAttribute('aria-activedescendant') ?? '')?.textContent;
    await screen.findAllByRole('option');
    expect(chosen()).toContain('Roman history');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    expect(chosen()).toContain('Roman roads');
    // False: the move to the next stop was stopped.
    expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(false);
  });

  it('navigates to the profile on Enter over a person', async () => {
    mockedPlayers.mockResolvedValue({
      players: [
        {
          id: 'u-alice',
          username: 'Alice',
          avatar: null,
          avatarCard: null,
          cards: 41,
          relationship: 'none',
        },
      ],
    });
    openPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'alice' } });
    expect(await screen.findByText('Alice')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(pushed).toEqual(['/profile?userId=u-alice']);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves the Enter and Escape of a word still being typed to the keyboard', async () => {
    openPalette();
    const field = screen.getByRole('combobox');
    fireEvent.change(field, { target: { value: '東京' } });
    expect(await screen.findByText(/no matches for/i)).toBeTruthy();
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    // Safari's own way of saying it.
    fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    expect(pushed).toEqual([]);
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(pushed).toEqual([`/catalog?q=${encodeURIComponent('東京')}`]);
  });

  it('reads the sets once while it is open, and again the next time', async () => {
    openPalette();
    for (const word of ['zzz-one', 'zzz-two']) {
      fireEvent.change(screen.getByRole('combobox'), { target: { value: word } });
      expect(await screen.findByText(`No matches for “${word}”.`)).toBeTruthy();
    }
    expect(mockedCatalogue).toHaveBeenCalledTimes(2);
    expect(mockedSets).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));
    });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzz-three' } });
    expect(await screen.findByText('No matches for “zzz-three”.')).toBeTruthy();
    expect(mockedSets).toHaveBeenCalledTimes(2);
  });

  it('asks for the sets again after a read that failed', async () => {
    mockedSets.mockRejectedValueOnce(new Error('offline'));
    openPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzz-one' } });
    expect(await screen.findByText('No matches for “zzz-one”.')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzz-two' } });
    expect(await screen.findByText('No matches for “zzz-two”.')).toBeTruthy();
    expect(mockedSets).toHaveBeenCalledTimes(2);
  });

  it('reports empty results and closes on Escape', async () => {
    openPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzz-no-match' } });
    expect(await screen.findByText(/no matches for/i)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('drops the answers to the previous search when the next one fails', async () => {
    mockedPlayers.mockResolvedValueOnce({
      players: [
        {
          id: 'u-alice',
          username: 'Alice',
          avatar: null,
          avatarCard: null,
          cards: 41,
          relationship: 'none',
        },
      ],
    });
    openPalette();
    const field = screen.getByRole('combobox');
    fireEvent.change(field, { target: { value: 'ali' } });
    expect(await screen.findByText('Alice')).toBeTruthy();

    mockedPlayers.mockRejectedValueOnce(new Error('offline'));
    fireEvent.change(field, { target: { value: 'volcano' } });
    expect(await screen.findByText(/no matches for/i)).toBeTruthy();
    // Enter opens what was typed, not the player found before.
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(pushed).toEqual(['/catalog?q=volcano']);
  });

  it('goes to a page by its name', async () => {
    openPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'wishl' } });
    const option = await screen.findByRole('option', { name: /Wishlist/ });
    fireEvent.click(option);
    expect(pushed).toEqual(['/collection/wishlist']);
  });
});
