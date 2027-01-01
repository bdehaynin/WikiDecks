/**
 * lib/artwork-overrides.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for the legal artwork override map.
 *
 * These tests guard the shape of the data, not the pixels: every entry must
 * carry a verifiable HTTPS URL, a source page and a license, because an
 * override without attribution is barely better than the fair-use image it
 * replaces. URL liveness itself is verified by hand before an entry lands
 * here (see the module docs) - HTTP checks in unit tests would be slow and
 * flaky.
 */

import { describe, expect, it } from 'vitest';

import {
  ARTWORK_OVERRIDES,
  getArtworkOverride,
  OVERRIDE_COUNT,
  resolveCardImage,
} from './artwork-overrides';

describe('ARTWORK_OVERRIDES', () => {
  it('covers the expected pop-culture titles', () => {
    for (const title of [
      'Mona Lisa',
      'Pokémon',
      'Harry Potter',
      'Star Wars',
      'Dune (novel)',
      'Jurassic Park (film)',
      'The Lord of the Rings',
      'Eiffel Tower',
      'One World Trade Center',
      'World Trade Center (2001–present)',
      'Minecraft',
      'FIFA World Cup',
      'Pirates of the Caribbean (film series)',
      'Fast & Furious',
      'X-Men (film series)',
      'The Hunger Games',
      'The Lord of the Rings (film series)',
      'Rick and Morty',
      'Tardigrade',
    ]) {
      expect(ARTWORK_OVERRIDES[title], `missing override for ${title}`).toBeDefined();
    }
    expect(OVERRIDE_COUNT).toBeGreaterThanOrEqual(19);
  });

  it('gives every entry a complete attribution set', () => {
    for (const [title, entry] of Object.entries(ARTWORK_OVERRIDES)) {
      expect(entry.url, `${title}: url`).toMatch(/^https:\/\/thumb\.wikimedia\.org\//);
      expect(entry.sourceUrl, `${title}: sourceUrl`).toMatch(
        /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/,
      );
      expect(entry.license.length, `${title}: license`).toBeGreaterThan(0);
      expect(entry.licenseUrl, `${title}: licenseUrl`).toMatch(/^https:\/\//);
      expect(entry.credit.length, `${title}: credit`).toBeGreaterThan(0);
    }
  });

  it('names the verified creator for every current override', () => {
    const creators: Record<string, string> = {
      'Mona Lisa': 'Leonardo da Vinci',
      Pokémon: 'Super Festivals',
      'Harry Potter': 'GabboT',
      'Star Wars': 'Bob B. Brown',
      'Dune (novel)': 'SpiritedMichelle',
      'Jurassic Park (film)': 'Doug Kline',
      'The Lord of the Rings': 'Eden, Janine and Jim',
      'Eiffel Tower': 'Tristan Nitot',
      'One World Trade Center': 'Roy Luck',
      'World Trade Center (2001–present)': 'Kozak4512',
      Minecraft: 'Xbox México',
      'FIFA World Cup': 'Djuradj Vujcic',
      'Pirates of the Caribbean (film series)': 'Super Festivals',
      'Fast & Furious': 'Xnatedawgx',
      'X-Men (film series)': 'Flickr user 28277470@N05',
      'The Hunger Games': 'Pikawil',
      'The Lord of the Rings (film series)': 'Joe Ross',
      'Rick and Morty': 'LostplanetKD73',
      Tardigrade: 'Schokraie E',
    };

    for (const [title, creator] of Object.entries(creators)) {
      expect(ARTWORK_OVERRIDES[title]?.credit, title).toContain(creator);
    }
  });
});

describe('getArtworkOverride', () => {
  it('returns the entry for an exact canonical title', () => {
    const entry = getArtworkOverride('Star Wars');
    expect(entry?.license).toBe('Public domain mark');
    expect(entry?.credit).toContain('Bob B. Brown');
  });

  it('returns null for titles without an override', () => {
    expect(getArtworkOverride('Ada Lovelace')).toBeNull();
    expect(getArtworkOverride('')).toBeNull();
  });

  it('does not fuzzy-match: near-misses stay on Wikipedia art', () => {
    expect(getArtworkOverride('star wars')).toBeNull();
    expect(getArtworkOverride('Star Wars ')).toBeNull();
  });
});

describe('resolveCardImage', () => {
  const wiki = 'https://upload.wikimedia.org/example.jpg';

  it('prefers an explicit DB custom value above all else', () => {
    const custom = 'https://example.com/hand-picked.jpg';
    expect(
      resolveCardImage({ wikiTitle: 'Star Wars', customImageUrl: custom, imageUrl: wiki }),
    ).toEqual({ url: custom, isCustom: true, credit: null });
  });

  it('uses the override map when no DB value exists', () => {
    const resolved = resolveCardImage({ wikiTitle: 'Star Wars', imageUrl: wiki });
    expect(resolved.url).toBe(ARTWORK_OVERRIDES['Star Wars']?.url);
    expect(resolved.isCustom).toBe(true);
    expect(resolved.credit).toContain('Wikimedia Commons');
  });

  it('replaces the incorrect stored Mona Lisa portrait with the verified painting', () => {
    const wrongPortrait =
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/94/Baldassare_Castiglione.jpg/1280px-Baldassare_Castiglione.jpg';
    const resolved = resolveCardImage({ wikiTitle: 'Mona Lisa', imageUrl: wrongPortrait });
    expect(resolved.url).toBe(ARTWORK_OVERRIDES['Mona Lisa']?.url);
    expect(resolved.credit).toContain('public domain');
  });

  it('falls back to Wikipedia art for ordinary titles', () => {
    expect(resolveCardImage({ wikiTitle: 'Ada Lovelace', imageUrl: wiki })).toEqual({
      url: wiki,
      isCustom: false,
      credit: null,
    });
  });

  it('returns null url when nothing is available', () => {
    expect(resolveCardImage({ wikiTitle: 'Ada Lovelace' })).toEqual({
      url: null,
      isCustom: false,
      credit: null,
    });
  });
});
