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
  it('interleaves every available rarity without altering real stats or filling with popular subjects', () => {
    const titles = [
      'Yellow-throated woodpecker',
      'Blue-eyed black lemur',
      'Haleakalā National Park',
      'Coral reef',
      'Saturn',
      'Moon',
    ];
    const originals = titles.map((title, i) => card(title, RARITY_TIERS[i]!));
    const result = selectLandingCards([
      card('Donald Trump', 'LEGENDARY'),
      ...[...originals].reverse(),
      card('Jupiter', 'LEGENDARY'),
      card('Aurora', 'ULTRA_RARE'),
      card('Glacier', 'SUPER_RARE'),
    ]);
    expect(result.slice(0, 6).map((value) => value.rarity)).toEqual(RARITY_TIERS);
    expect(result.map((value) => value.wikiTitle)).not.toContain('Donald Trump');
    originals.forEach((original) => expect(result).toContain(original));
    expect(result.filter((value) => value.rarity === 'LEGENDARY')).toHaveLength(2);
  });

  it('omits missing artwork and sensitive cards even on the editorial shortlist', () => {
    const sensitive = { ...card('Moon', 'LEGENDARY'), isSensitive: true };
    const noArt = { ...card('Saturn', 'ULTRA_RARE'), imageUrl: null };
    const allowed = card('Coral reef', 'SUPER_RARE');
    expect(selectLandingCards([sensitive, noArt, allowed])).toEqual([allowed]);
    expect(selectLandingCards([])).toEqual([]);
  });
});
