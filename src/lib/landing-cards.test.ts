import { describe, expect, it } from 'vitest';
import type { DisplayCard } from './card-types';
import { selectLandingCards } from './landing-cards';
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
      card('Anaea andria', 'COMMON'),
      card('Kitakami Mountains', 'COMMON'),
      card('Khanom babin', 'PC'),
      card('Zabeel Park', 'PC'),
      card('Lonicera tatarica', 'PC'),
      card('Eurasian wryneck', 'RARE'),
      card('Tough Call', 'RARE'),
      card('Juniperus communis', 'RARE'),
      card('Coral reef', 'SUPER_RARE'),
      card('Glacier', 'SUPER_RARE'),
      card('Rainforest', 'SUPER_RARE'),
      card('Parthenon', 'ULTRA_RARE'),
      card('Athena', 'ULTRA_RARE'),
      card('Saturn', 'ULTRA_RARE'),
      card('Aurora', 'ULTRA_RARE'),
      card('Mona Lisa', 'LEGENDARY'),
      card('Moon', 'LEGENDARY'),
      card('Jupiter', 'LEGENDARY'),
      card('Donald Trump', 'LEGENDARY'),
    ];
    const result = selectLandingCards([...rows].reverse());
    expect(result).toHaveLength(12);
    expect(result.slice(0, 6).map((value) => value.rarity)).toEqual(RARITY_TIERS);
    expect(result.map((value) => value.wikiTitle)).toContain('Parthenon');
    expect(result.map((value) => value.wikiTitle)).toContain('Athena');
    expect(result.map((value) => value.wikiTitle)).not.toContain('Donald Trump');
    expect(
      result.filter((value) => ['Moon', 'Jupiter', 'Saturn', 'Aurora'].includes(value.wikiTitle)),
    ).toHaveLength(1);
    expect(
      result.filter((value) =>
        ['Blue-throated hillstar', 'Anaea andria', 'Eurasian wryneck'].includes(value.wikiTitle),
      ),
    ).toHaveLength(2);
    for (const selected of result) expect(rows).toContain(selected);
  });
  it('only features monuments with a genuine Ultra Rare or Legendary rarity', () => {
    const uncommon = card('Parthenon', 'PC');
    const legendary = card('Colosseum', 'LEGENDARY');
    expect(selectLandingCards([uncommon, legendary])).toEqual([legendary]);
    expect(uncommon.rarity).toBe('PC');
  });

  it('omits missing artwork and sensitive cards even on the editorial shortlist', () => {
    const sensitive = { ...card('Moon', 'LEGENDARY'), isSensitive: true };
    const noArt = { ...card('Saturn', 'ULTRA_RARE'), imageUrl: null };
    const allowed = card('Coral reef', 'SUPER_RARE');
    expect(selectLandingCards([sensitive, noArt, allowed])).toEqual([allowed]);
    expect(selectLandingCards([])).toEqual([]);
  });
});
