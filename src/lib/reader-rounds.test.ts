import { describe, expect, it } from 'vitest';

import type { DisplayCard } from '@/lib/card-types';
import { mostRead, READER_ROUNDS, readerRounds } from '@/lib/reader-rounds';

function card(title: string, pageviews: number, more: Partial<DisplayCard> = {}): DisplayCard {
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
    ...more,
  };
}

const pool = [
  card('Sushi', 90_000),
  card('Zeus', 105_000),
  card('Violin', 40_000),
  card('Glacier', 30_000),
  card('Meteora', 20_000),
  card('Coral reef', 10_000),
];

describe('readerRounds', () => {
  it('starts with the shared card against its closest clear rival', () => {
    const rounds = readerRounds(card('Ben Nevis', 100_000), pool);
    // Zeus is closer, but too close to call.
    expect(rounds[0]!.map((c) => c.wikiTitle)).toEqual(['Ben Nevis', 'Violin']);
  });

  it('never plays a card twice, or the shared card against itself', () => {
    const rounds = readerRounds(card('Sushi', 90_000), pool);
    const titles = rounds.flat().map((c) => c.wikiTitle);
    expect(rounds).toHaveLength(READER_ROUNDS);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('leaves out blurred cards and cards without a known readership', () => {
    expect(readerRounds(card('Ben Nevis', 0), pool)).toEqual([]);
    expect(readerRounds(card('Ben Nevis', 100, { isSensitive: true }), pool)).toEqual([]);
    const rounds = readerRounds(card('Ben Nevis', 100), [
      card('Hidden', 200, { isSensitive: true }),
      card('Unknown', 0),
    ]);
    expect(rounds).toEqual([]);
  });

  it('knows which card has more readers', () => {
    expect(mostRead([card('a', 2), card('b', 1)])).toBe(0);
    expect(mostRead([card('a', 1), card('b', 2)])).toBe(1);
  });
});
