import { describe, expect, it } from 'vitest';

import {
  cardSitemapFile,
  DEFAULT_SITEMAP_MAX_CARDS,
  findCardSitemap,
  planCardSitemaps,
  sitemapIndexXml,
  sitemapLowestRarity,
  sitemapMaxCards,
  urlSetXml,
} from '@/lib/sitemap';

describe('planCardSitemaps', () => {
  it('lists rarest cards first and splits each rarity into chunks', () => {
    const parts = planCardSitemaps({ LEGENDARY: 5, ULTRA_RARE: 12, COMMON: 3 }, 1_000, 'COMMON', 5);
    expect(parts.map(cardSitemapFile)).toEqual([
      'cards-legendary-0.xml',
      'cards-ultra-rare-0.xml',
      'cards-ultra-rare-1.xml',
      'cards-ultra-rare-2.xml',
      'cards-common-0.xml',
    ]);
    expect(parts[3]).toEqual({ rarity: 'ULTRA_RARE', part: 2, fromSlot: 10, toSlot: 12 });
  });

  it('stops at the card cap, cutting the last chunk short', () => {
    const parts = planCardSitemaps({ LEGENDARY: 4, SUPER_RARE: 100, RARE: 50 }, 10, 'COMMON', 5);
    expect(parts).toEqual([
      { rarity: 'LEGENDARY', part: 0, fromSlot: 0, toSlot: 4 },
      { rarity: 'SUPER_RARE', part: 0, fromSlot: 0, toSlot: 5 },
      { rarity: 'SUPER_RARE', part: 1, fromSlot: 5, toSlot: 6 },
    ]);
  });

  it('stops at the lowest rarity asked for', () => {
    const parts = planCardSitemaps({ LEGENDARY: 3, ULTRA_RARE: 4, RARE: 9 }, 1_000, 'LEGENDARY');
    expect(parts).toEqual([{ rarity: 'LEGENDARY', part: 0, fromSlot: 0, toSlot: 3 }]);
    expect(
      planCardSitemaps({ LEGENDARY: 3, ULTRA_RARE: 4, RARE: 9 }, 1_000, 'ULTRA_RARE'),
    ).toHaveLength(2);
  });

  it('lists nothing when the cap is zero or the catalogue is empty', () => {
    expect(planCardSitemaps({ RARE: 10 }, 0)).toEqual([]);
    expect(planCardSitemaps({}, 100)).toEqual([]);
  });

  it('finds a part by its file name and rejects unknown files', () => {
    const parts = planCardSitemaps({ PC: 30 }, 100, 'COMMON', 10);
    expect(findCardSitemap(parts, 'cards-pc-2.xml')).toEqual({
      rarity: 'PC',
      part: 2,
      fromSlot: 20,
      toSlot: 30,
    });
    expect(findCardSitemap(parts, 'cards-pc-3.xml')).toBeNull();
    expect(findCardSitemap(parts, '../etc.xml')).toBeNull();
  });
});

describe('sitemapLowestRarity', () => {
  it('reads a rarity name and defaults to Legendary', () => {
    expect(sitemapLowestRarity('ultra-rare')).toBe('ULTRA_RARE');
    expect(sitemapLowestRarity('RARE')).toBe('RARE');
    expect(sitemapLowestRarity(undefined)).toBe('LEGENDARY');
    expect(sitemapLowestRarity('mythic')).toBe('LEGENDARY');
  });
});

describe('sitemapMaxCards', () => {
  it('reads a whole number and falls back to the default otherwise', () => {
    expect(sitemapMaxCards('250000')).toBe(250_000);
    expect(sitemapMaxCards('0')).toBe(0);
    expect(sitemapMaxCards(undefined)).toBe(DEFAULT_SITEMAP_MAX_CARDS);
    expect(sitemapMaxCards('lots')).toBe(DEFAULT_SITEMAP_MAX_CARDS);
    expect(sitemapMaxCards('-5')).toBe(DEFAULT_SITEMAP_MAX_CARDS);
  });
});

describe('sitemap XML', () => {
  it('escapes URLs and writes lastmod in ISO form', () => {
    const xml = urlSetXml([
      { loc: 'https://x.test/a?b=1&c=2', lastmod: new Date('2026-12-18T00:00:00Z') },
    ]);
    expect(xml).toContain('<loc>https://x.test/a?b=1&amp;c=2</loc>');
    expect(xml).toContain('<lastmod>2026-12-18T00:00:00.000Z</lastmod>');
    expect(xml.startsWith('<?xml')).toBe(true);
  });

  it('writes a sitemap index', () => {
    const xml = sitemapIndexXml([{ loc: 'https://x.test/sitemaps/pages.xml' }]);
    expect(xml).toContain('<sitemapindex');
    expect(xml).toContain('<sitemap><loc>https://x.test/sitemaps/pages.xml</loc></sitemap>');
  });
});
