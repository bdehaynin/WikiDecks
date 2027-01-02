// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import { buildSeasonRecap } from '@/lib/season-recap';
import { SharedRecap } from './shared-recap';

afterEach(cleanup);

const card = (id: string, title: string) =>
  ({
    id,
    wikiTitle: title,
    displayTitle: title,
    snippet: '',
    imageUrl: null,
    rarity: 'RARE',
    rarityLabel: 'Rare',
    raritySlug: 'rare',
    qScore: null,
    atk: 10,
    def: 10,
    power: 20,
    pageviews: 100,
    categories: [],
    pageUrl: null,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    isSensitive: false,
  }) as unknown as DisplayCard;

const recap = buildSeasonRecap({
  year: 2026,
  username: 'ada',
  cardsCollected: 42,
  uniqueOwned: 30,
  battlesWon: 2,
  tradesCompleted: 1,
  auctionsSold: 0,
  worldFirsts: 1,
  categories: ['Rivers', 'Rivers', 'Rivers'],
  firstCard: card('c1', 'Nile'),
  bestCard: card('c2', 'Amazon River'),
  joinedAt: '2026-11-02T10:00:00.000Z',
});

describe('SharedRecap', () => {
  it("shows the player's season to other people", () => {
    render(<SharedRecap recap={recap} signedIn={false} />);
    expect(screen.getByRole('heading', { name: "ada's first season" })).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('Rivers')).toBeTruthy();
    expect(screen.getByText('First card of 2026')).toBeTruthy();
    expect(screen.getByText('Best pull')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open your first pack' }).getAttribute('href')).toBe(
      '/first-pack',
    );
  });

  it('gives a visitor a small header and a word on the game, with only the stats played', () => {
    render(<SharedRecap recap={recap} signedIn={false} />);
    expect(screen.getByRole('link', { name: 'Sign up' })).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'Your own season starts with one pack' }),
    ).toBeTruthy();
    expect(screen.getByText('Trades')).toBeTruthy();
    expect(screen.queryByText('Auctions sold')).toBeNull();
    expect(screen.queryByText(/Every WikiDecks card is a Wikipedia article/)).toBeNull();
  });

  it('sends signed-in visitors to their own recap', () => {
    render(<SharedRecap recap={recap} signedIn />);
    expect(screen.getByRole('link', { name: 'See your own season' }).getAttribute('href')).toBe(
      '/recap',
    );
  });
});
