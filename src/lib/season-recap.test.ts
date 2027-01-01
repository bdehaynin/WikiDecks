import { describe, expect, it } from 'vitest';

import type { DisplayCard } from './card-types';
import {
  buildSeasonRecap,
  favouriteCategory,
  isRecapSeason,
  isShareableRecapYear,
  recapPersona,
  recapShareText,
  recapStats,
  recapYear,
  sharedRecapDescription,
  sharedRecapHeading,
  type RecapCounts,
} from './season-recap';

const card = (id: string) =>
  ({ id, displayTitle: id, rarityLabel: 'Legendary', rarity: 'LEGENDARY' }) as DisplayCard;

const counts = (extra: Partial<RecapCounts> = {}): RecapCounts => ({
  year: 2026,
  username: 'ada',
  cardsCollected: 120,
  uniqueOwned: 90,
  battlesWon: 0,
  tradesCompleted: 0,
  auctionsSold: 0,
  worldFirsts: 0,
  categories: [],
  firstCard: null,
  bestCard: null,
  joinedAt: '2026-11-02T10:00:00.000Z',
  ...extra,
});

describe('recap season', () => {
  it('is open in December and the first half of January', () => {
    expect(isRecapSeason(new Date('2026-12-01T00:00:00Z'))).toBe(true);
    expect(isRecapSeason(new Date('2027-01-15T23:00:00Z'))).toBe(true);
    expect(isRecapSeason(new Date('2027-01-16T00:00:00Z'))).toBe(false);
    expect(isRecapSeason(new Date('2026-11-30T23:59:00Z'))).toBe(false);
  });

  it('looks back on last year during January', () => {
    expect(recapYear(new Date('2027-01-05T00:00:00Z'))).toBe(2026);
    expect(recapYear(new Date('2026-12-20T00:00:00Z'))).toBe(2026);
  });
});

describe('favouriteCategory', () => {
  const cards = (category: string, count: number) => Array<string>(count).fill(category);

  it('picks the most frequent, breaking ties alphabetically', () => {
    expect(
      favouriteCategory([...cards('Rivers', 3), ...cards('Films', 3), ...cards('Birds', 1)]),
    ).toBe('Films');
    expect(favouriteCategory([])).toBeNull();
  });

  it('has no favourite when no subject comes back', () => {
    expect(favouriteCategory(['Rivers', 'Films', 'Films', 'Birds'])).toBeNull();
  });

  it('skips dates, Wikipedia housekeeping and stub categories', () => {
    expect(
      favouriteCategory([
        ...cards('Articles with short description', 9),
        ...cards('Short description is different from Wikidata', 9),
        ...cards('Certification Table Entry usages for United States', 9),
        ...cards('Year of birth unknown', 9),
        ...cards('Afyonkarahisar Province geography stubs', 9),
        ...cards('1939 conflicts', 9),
        ...cards('Cars introduced in 1970', 9),
        ...cards('20th-century American male writers', 9),
        ...cards('1980s cars', 3),
      ]),
    ).toBe('1980s cars');
    expect(favouriteCategory(cards('All stub articles', 5))).toBeNull();
  });
});

describe('recapStats', () => {
  it('leaves out what the player never did, but keeps cards and articles', () => {
    const labels = (extra: Partial<RecapCounts>) =>
      recapStats(buildSeasonRecap(counts(extra))).map(([label]) => label);
    expect(labels({ cardsCollected: 0, uniqueOwned: 0 })).toEqual(['Cards', 'Articles']);
    expect(labels({ battlesWon: 2 })).toEqual(['Cards', 'Articles', 'Battles won']);
  });
});

describe('recapPersona', () => {
  it('names a newcomer when nothing happened yet', () => {
    expect(
      recapPersona({
        cardsCollected: 0,
        battlesWon: 0,
        tradesCompleted: 0,
        auctionsSold: 0,
        worldFirsts: 0,
      }).title,
    ).toBe('The Newcomer');
  });

  it('weights a battle like several cards', () => {
    expect(
      recapPersona({
        cardsCollected: 40,
        battlesWon: 5,
        tradesCompleted: 0,
        auctionsSold: 0,
        worldFirsts: 0,
      }).title,
    ).toBe('The Quiz Champion');
  });
});

describe('buildSeasonRecap', () => {
  it('calls this year a first season and skips empty slides', () => {
    const recap = buildSeasonRecap(counts({ firstCard: card('a'), bestCard: card('b') }));
    expect(recap.heading).toBe('Your first season');
    const kinds = recap.slides.map((slide) => slide.kind);
    expect(kinds[0]).toBe('intro');
    expect(kinds.at(-1)).toBe('summary');
    expect(kinds.filter((kind) => kind === 'card')).toHaveLength(2);
    expect(
      recap.slides.some((slide) => slide.kind === 'stat' && slide.label === 'battles won'),
    ).toBe(false);
  });

  it('does not show the same card twice when the first pull is also the best', () => {
    const recap = buildSeasonRecap(counts({ firstCard: card('a'), bestCard: card('a') }));
    expect(recap.slides.filter((slide) => slide.kind === 'card')).toHaveLength(1);
  });

  it('names an older account by its year and writes a share line', () => {
    const recap = buildSeasonRecap(
      counts({ joinedAt: '2025-03-01T00:00:00Z', battlesWon: 3, worldFirsts: 2 }),
    );
    expect(recap.heading).toBe('Your 2026 season');
    expect(recapShareText(recap)).toBe(
      "My 2026 season on WikiDecks: 120 cards collected, 3 battles won, 2 world firsts. I'm The Collector.",
    );
  });
});

describe('shared recap', () => {
  it('names the player in the heading other people read', () => {
    expect(sharedRecapHeading(buildSeasonRecap(counts()))).toBe("ada's first season");
    expect(sharedRecapHeading(buildSeasonRecap(counts({ joinedAt: '2025-03-01T00:00:00Z' })))).toBe(
      "ada's 2026 season",
    );
  });

  it('describes the season for link previews', () => {
    const recap = buildSeasonRecap(counts({ battlesWon: 3 }));
    expect(sharedRecapDescription(recap)).toBe(
      'The Collector on WikiDecks: 120 cards collected, 3 battles won.',
    );
    expect(recapShareText(recap)).toMatch(/^My first season on WikiDecks/);
  });

  it('names only the kinds of deals the player made', () => {
    const line = (extra: Partial<RecapCounts>) =>
      buildSeasonRecap(counts(extra)).slides.find(
        (slide) => slide.kind === 'stat' && slide.icon === 'deals',
      );
    expect(line({ tradesCompleted: 1 })).toMatchObject({ line: '1 trade.' });
    expect(line({ tradesCompleted: 1800 })).toMatchObject({ line: '1,800 trades.' });
    expect(line({ auctionsSold: 2 })).toMatchObject({ line: '2 auctions sold.' });
    expect(line({ tradesCompleted: 3, auctionsSold: 1 })).toMatchObject({
      line: '3 trades and 1 auction sold.',
    });
  });

  it('only opens years that have started', () => {
    const now = new Date('2027-01-10T00:00:00Z');
    expect(isShareableRecapYear(2026, now)).toBe(true);
    expect(isShareableRecapYear(2027, now)).toBe(true);
    expect(isShareableRecapYear(2028, now)).toBe(false);
    expect(isShareableRecapYear(1999, now)).toBe(false);
    expect(isShareableRecapYear(2026.5, now)).toBe(false);
  });
});
