import { describe, expect, it } from 'vitest';
import type { DisplayCard } from './card-types';
import {
  LANDING_CARD_SELECTION,
  LANDING_FEATURE_TITLES,
  selectLandingCards,
  selectLandingShowcase,
} from './landing-cards';
import { RARITY_TIERS, type RarityTier } from './scoring';

function card(wikiTitle: string, rarity: RarityTier): DisplayCard {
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
  };
}

describe('curated landing cards', () => {
  it('interleaves genuine rarities while capping repeated visual categories', () => {
    const rows = [
      card('Blue-throated hillstar', 'COMMON'),
      card('Lonicera tatarica', 'PC'),
      card('Venice Simplon-Orient-Express', 'RARE'),
      card('Coral reef', 'SUPER_RARE'),
      card('Violin', 'SUPER_RARE'),
      card('Desert', 'SUPER_RARE'),
      card('Meteora', 'SUPER_RARE'),
      card('Parthenon', 'ULTRA_RARE'),
      card('Zeus', 'ULTRA_RARE'),
      card('Cyllene (horse)', 'PC'),
      card('Clownfish', 'SUPER_RARE'),
      card('Mona Lisa', 'LEGENDARY'),
      card('North Pennines', 'PC'),
      card('Juniperus communis', 'RARE'),
      card('Glacier', 'SUPER_RARE'),
      card('NGC 3718', 'COMMON'),
      card('Mary Anning', 'SUPER_RARE'),
      card('TVR Tuscan Speed Six', 'RARE'),
      card('Centered cube number', 'COMMON'),
      card('The Great Wave off Kanagawa', 'ULTRA_RARE'),
      card('Croissant', 'ULTRA_RARE'),
      card('Donald Trump', 'LEGENDARY'),
      card('Athena', 'ULTRA_RARE'),
      card('Tough Call', 'RARE'),
    ];
    const result = selectLandingCards([...rows].reverse());
    expect(result).toHaveLength(9);
    expect(result.slice(0, 5).map((value) => value.rarity)).toEqual(RARITY_TIERS.slice(0, 5));
    expect(result.filter((value) => value.rarity === 'SUPER_RARE')).toHaveLength(4);
    expect(result.filter((value) => value.rarity === 'ULTRA_RARE')).toHaveLength(2);
    expect(result.filter((value) => value.rarity === 'LEGENDARY')).toHaveLength(0);
    expect(result.map((value) => value.wikiTitle)).toContain('Parthenon');
    expect(result.map((value) => value.wikiTitle)).toContain('Zeus');
    expect(result.map((value) => value.wikiTitle)).not.toContain('Donald Trump');
    expect(result.map((value) => value.wikiTitle)).not.toContain('Mona Lisa');
    expect(
      result.filter((value) =>
        ['Blue-throated hillstar', 'Anaea andria', 'Eurasian wryneck'].includes(value.wikiTitle),
      ),
    ).toHaveLength(1);
    for (const selected of result) expect(rows).toContain(selected);
  });
  it('only features monuments at Ultra Rare rarity in the carousel', () => {
    const uncommon = card('Parthenon', 'PC');
    const ultraRare = card('Parthenon', 'ULTRA_RARE');
    expect(selectLandingCards([uncommon])).toEqual([]);
    expect(selectLandingCards([ultraRare])).toEqual([ultraRare]);
    expect(uncommon.rarity).toBe('PC');
  });

  it('omits missing artwork and sensitive cards even on the editorial shortlist', () => {
    const sensitive = { ...card('Moon', 'LEGENDARY'), isSensitive: true };
    const noArt = { ...card('Zeus', 'ULTRA_RARE'), imageUrl: null };
    const allowed = card('Coral reef', 'SUPER_RARE');
    expect(selectLandingCards([sensitive, noArt, allowed])).toEqual([allowed]);
    expect(selectLandingCards([])).toEqual([]);
  });
  it('uses distinct subjects for the carousel and every feature miniature', () => {
    const subjects = [
      ...LANDING_CARD_SELECTION.map((entry) => entry.title),
      ...LANDING_FEATURE_TITLES,
    ];
    const rarityByTitle: Record<string, RarityTier> = {
      'Blue-throated hillstar': 'COMMON',
      'Lonicera tatarica': 'PC',
      'Venice Simplon-Orient-Express': 'RARE',
      'Coral reef': 'SUPER_RARE',
      Violin: 'SUPER_RARE',
      Desert: 'SUPER_RARE',
      Meteora: 'SUPER_RARE',
      Parthenon: 'ULTRA_RARE',
      Zeus: 'ULTRA_RARE',
      'Cyllene (horse)': 'PC',
      Clownfish: 'SUPER_RARE',
      'Mona Lisa': 'LEGENDARY',
      'North Pennines': 'PC',
      'Juniperus communis': 'RARE',
      Glacier: 'SUPER_RARE',
      'NGC 3718': 'COMMON',
      'Mary Anning': 'SUPER_RARE',
      'TVR Tuscan Speed Six': 'RARE',
      'Centered cube number': 'COMMON',
      'The Great Wave off Kanagawa': 'ULTRA_RARE',
      Croissant: 'ULTRA_RARE',
    };
    const rows = subjects.map((title) => card(title, rarityByTitle[title]!));
    const { carousel, features } = selectLandingShowcase([...rows, ...rows]);
    const all = [...carousel, ...features];
    expect(features).toHaveLength(LANDING_FEATURE_TITLES.length);
    expect(new Set(all.map((value) => value.wikiTitle)).size).toBe(all.length);
    expect(features.some((value) => carousel.includes(value))).toBe(false);
    expect(new Set(all.map((value) => value.rarity))).toEqual(new Set(RARITY_TIERS));
    expect(all.filter((value) => value.rarity === 'ULTRA_RARE' || value.rarity === 'LEGENDARY'))
      .toHaveLength(5);
  });

  it('excludes rejected subjects and permits only one editorial bird', () => {
    const titles = [
      ...LANDING_CARD_SELECTION.map((entry) => entry.title),
      ...LANDING_FEATURE_TITLES,
    ];
    for (const rejected of [
      'Tough Call',
      'Athena',
      'Eurasian wryneck',
      'Red panda',
      'The Starry Night',
      'Mount Fuji',
      'Taj Mahal',
    ]) {
      expect(titles).not.toContain(rejected);
    }
    expect(LANDING_CARD_SELECTION.filter((entry) => entry.group === 'birds')).toHaveLength(1);
  });

  it('omits unavailable feature cards without reusing another subject', () => {
    const first = card(LANDING_FEATURE_TITLES[0], 'RARE');
    const sensitive = { ...card(LANDING_FEATURE_TITLES[1], 'RARE'), isSensitive: true };
    const noArt = { ...card(LANDING_FEATURE_TITLES[2], 'RARE'), imageUrl: null };
    expect(selectLandingShowcase([first, sensitive, noArt]).features).toEqual([first]);
  });
});
