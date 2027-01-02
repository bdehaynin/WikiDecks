// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import type { ReaderRound } from '@/lib/reader-rounds';

import { ReaderDuel } from './reader-duel';

vi.mock('next-auth/react', () => ({ useSession: () => ({ status: 'unauthenticated' }) }));

function card(title: string, pageviews: number): DisplayCard {
  return {
    id: title,
    wikiTitle: title,
    displayTitle: title,
    snippet: '',
    imageUrl: null,
    rarity: 'RARE',
    rarityLabel: 'Rare',
    raritySlug: 'rare',
    atk: 1,
    def: 1,
    power: 2,
    pageviews,
    categories: [],
    pageUrl: '',
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

const rounds: ReaderRound[] = [
  [card('Ben Nevis', 41_873), card('Meteora', 30_000)],
  [card('Violin', 100), card('Zeus', 200)],
];

afterEach(cleanup);

it('shows the readership only once a card is picked, and counts one pick per round', () => {
  render(<ReaderDuel rounds={rounds} />);
  expect(screen.queryByText('41,873')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Ben Nevis' }));
  expect(screen.getByText('41,873')).toBeDefined();
  expect(screen.getByRole('status').textContent).toBe('Correct!');
  // A second tap after the answer changes nothing.
  fireEvent.click(screen.getByRole('button', { name: 'Meteora' }));
  expect(screen.getByRole('status').textContent).toBe('Correct!');

  fireEvent.click(screen.getByRole('button', { name: 'Next round' }));
  fireEvent.click(screen.getByRole('button', { name: 'Violin' }));
  expect(screen.getByRole('status').textContent).toBe('You got 1 out of 2');
  expect(screen.getByRole('link', { name: 'Open your first pack' }).getAttribute('href')).toBe(
    '/first-pack',
  );
});
