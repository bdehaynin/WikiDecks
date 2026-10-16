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
      card('Juniperus communis', 'RARE'),
      card('Coral reef', 'SUPER_RARE'),
      card('Violin', 'SUPER_RARE'),
      card('Parthenon', 'ULTRA_RARE'),
      card('Zeus', 'ULTRA_RARE'),
      card('Mona Lisa', 'LEGENDARY'),
      card('Moon', 'LEGENDARY'),
      card('Donald Trump', 'LEGENDARY'),
      card('Athena', 'ULTRA_RARE'),
      card('Tough Call', 'RARE'),
      card('Eurasian wryneck', 'RARE'),
    ];
    const result = selectLandingCards([...rows].reverse());
    expect(result).toHaveLength(9);
    expect(result.slice(0, 6).map((value) => value.rarity)).toEqual(RARITY_TIERS);
    expect(result.map((value) => value.wikiTitle)).toContain('Parthenon');
    expect(result.map((value) => value.wikiTitle)).toContain('Zeus');
    expect(result.map((value) => value.wikiTitle)).not.toContain('Donald Trump');
    expect(
      result.filter((value) => ['Moon', 'Jupiter', 'Saturn', 'Aurora'].includes(value.wikiTitle)),
    ).toHaveLength(1);
    expect(
      result.filter((value) =>
        ['Blue-throated hillstar', 'Anaea andria', 'Eurasian wryneck'].includes(value.wikiTitle),
      ),
    ).toHaveLength(1);
    for (const selected of result) expect(rows).toContain(selected);
  });
  it('only features monuments with a genuine Ultra Rare or Legendary rarity', () => {
    const uncommon = card('Parthenon', 'PC');
    const legendary = card('Parthenon', 'LEGENDARY');
    expect(selectLandingCards([uncommon])).toEqual([]);
    expect(selectLandingCards([legendary])).toEqual([legendary]);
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
    const rows = subjects.map((title) => card(title, 'LEGENDARY'));
    const { carousel, features } = selectLandingShowcase([...rows, ...rows]);
    const all = [...carousel, ...features];
    expect(features).toHaveLength(12);
    expect(new Set(all.map((value) => value.wikiTitle)).size).toBe(all.length);
    expect(features.some((value) => carousel.includes(value))).toBe(false);
  });

  it('excludes rejected subjects and permits only one editorial bird', () => {
    const titles = [
      ...LANDING_CARD_SELECTION.map((entry) => entry.title),
      ...LANDING_FEATURE_TITLES,
    ];
    for (const rejected of [
      'Tough Call',
      'Kitakami Mountains',
      'Khanom babin',
      'Zabeel Park',
      'Athena',
      'Eurasian wryneck',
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
