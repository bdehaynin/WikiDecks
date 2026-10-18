import { describe, expect, it } from 'vitest';
import type { DisplayCard } from './card-types';
import {
  LANDING_CARD_SELECTION,
  LANDING_FEATURE_TITLES,
  selectLandingCards,
  selectLandingShowcase,
} from './landing-cards';
import { RARITY_TIERS, type RarityTier } from './scoring';
import snapshot from '@/data/landing-cards.json';

function card(
  wikiTitle: string,
  rarity: RarityTier,
  extra: Partial<DisplayCard> = {},
): DisplayCard {
  return {
    id: wikiTitle,
    wikiTitle,
    displayTitle: wikiTitle,
    snippet: 'Summary',
    imageUrl: 'https://example.com/photo.jpg',
    rarity,
    rarityLabel: rarity,
    raritySlug: rarity,
    atk: 42,
    def: 51,
    power: 93,
    pageviews: 123,
    categories: [],
    pageUrl: 'https://en.wikipedia.org/wiki/Example',
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
    ...extra,
  };
}

const RARITY_BY_TITLE: Record<string, RarityTier> = {
  'Blue-throated hillstar': 'COMMON',
  'NGC 3718': 'COMMON',
  'North Pennines': 'PC',
  'Venice Simplon-Orient-Express': 'RARE',
  'Coral reef': 'SUPER_RARE',
  Violin: 'SUPER_RARE',
  Parthenon: 'ULTRA_RARE',
  Zeus: 'ULTRA_RARE',
  'Mona Lisa': 'LEGENDARY',
  'Albert Einstein': 'LEGENDARY',
  'Cyllene (horse)': 'PC',
  Clownfish: 'SUPER_RARE',
  'Michael Jackson': 'LEGENDARY',
  Glacier: 'SUPER_RARE',
  'Taj Mahal': 'LEGENDARY',
  'Mount Everest': 'LEGENDARY',
  'TVR Tuscan Speed Six': 'RARE',
  'The Great Wave off Kanagawa': 'ULTRA_RARE',
  'The Beatles': 'LEGENDARY',
  'Periodic table': 'LEGENDARY',
  'Golden Gate Bridge': 'ULTRA_RARE',
  Meteora: 'SUPER_RARE',
  Sushi: 'ULTRA_RARE',
  'Antikythera mechanism': 'ULTRA_RARE',
};

function fixtureCards(): DisplayCard[] {
  return Object.entries(RARITY_BY_TITLE).map(([title, rarity]) => card(title, rarity));
}

describe('curated landing cards', () => {
  it('has verified illustrated public data for all 24 distinct showcase slots', () => {
    const cards = snapshot.map((row) =>
      card(row.wikiTitle, row.rarity as RarityTier, {
        imageUrl: row.customImageUrl ?? row.imageUrl,
        isSensitive: row.isSensitive,
      }),
    );
    const { carousel, features } = selectLandingShowcase(cards);
    expect(carousel).toHaveLength(12);
    expect(features).toHaveLength(12);
    expect(new Set([...carousel, ...features].map((entry) => entry.wikiTitle)).size).toBe(24);
    for (const tier of RARITY_TIERS)
      expect(carousel.filter((entry) => entry.rarity === tier)).toHaveLength(2);
    expect([...carousel, ...features].every((entry) => entry.imageUrl && !entry.isSensitive)).toBe(
      true,
    );
  });
  it('shows exactly two illustrated cards per rarity with no matching neighbors, including the loop', () => {
    const result = selectLandingCards(fixtureCards(), () => 0.42);
    expect(result).toHaveLength(12);
    expect(result.map((value) => value.rarity).sort()).toEqual(
      RARITY_TIERS.flatMap((rarity) => [rarity, rarity]).sort(),
    );
    for (let index = 0; index < result.length; index += 1) {
      expect(result[index]?.rarity).not.toBe(result[(index + 1) % result.length]?.rarity);
    }
    expect(result.map((value) => value.wikiTitle)).not.toContain('Donald Trump');
    expect(result.find((value) => value.wikiTitle === 'Parthenon')?.rarity).toBe('ULTRA_RARE');
  });

  it('randomizes the order without changing the selected cards or rarity counts', () => {
    const cards = fixtureCards();
    const first = selectLandingCards(cards, () => 0.2);
    const second = selectLandingCards(cards, () => 0.8);
    expect(first.map((value) => value.wikiTitle).sort()).toEqual(
      second.map((value) => value.wikiTitle).sort(),
    );
    expect(first.map((value) => value.rarity)).not.toEqual(second.map((value) => value.rarity));
  });

  it('omits missing artwork and sensitive cards', () => {
    const allowed = card('Coral reef', 'SUPER_RARE');
    const rows = [
      card('Blue-throated hillstar', 'COMMON', { imageUrl: null }),
      card('NGC 3718', 'COMMON', { isSensitive: true }),
      allowed,
    ];
    expect(selectLandingCards(rows)).toEqual([allowed]);
    expect(selectLandingCards([])).toEqual([]);
  });

  it('keeps carousel and feature subjects distinct and shows all feature slots when available', () => {
    const rows = fixtureCards();
    const { carousel, features } = selectLandingShowcase(rows);
    const all = [...carousel, ...features];
    expect(carousel).toHaveLength(12);
    expect(features).toHaveLength(LANDING_FEATURE_TITLES.length);
    expect(new Set(all.map((value) => value.wikiTitle)).size).toBe(all.length);
    expect(new Set(all.map((value) => value.rarity))).toEqual(new Set(RARITY_TIERS));
    expect(features.filter((value) => value.rarity === 'ULTRA_RARE')).toHaveLength(4);
    expect(features.map((value) => value.wikiTitle)).toContain('The Great Wave off Kanagawa');
    expect(features.map((value) => value.wikiTitle)).not.toContain('Cleopatra');
  });

  it('keeps the carousel editorial, uses only one bird, and excludes plants', () => {
    expect(LANDING_CARD_SELECTION.some((entry) => /plant|tree/i.test(entry.group))).toBe(false);
    expect(LANDING_CARD_SELECTION.map((entry) => entry.title)).not.toContain('Lonicera tatarica');
    expect(LANDING_CARD_SELECTION.map((entry) => entry.title)).not.toContain('Juniperus communis');
    expect(LANDING_CARD_SELECTION.filter((entry) => entry.group === 'birds')).toHaveLength(1);
    for (const rejected of ['Donald Trump', 'Athena', 'Tough Call', 'Kitakami Mountains']) {
      expect(LANDING_CARD_SELECTION.map((entry) => entry.title)).not.toContain(rejected);
      expect(LANDING_FEATURE_TITLES).not.toContain(rejected);
    }
  });
});
