/**
 * lib/sitemap.ts
 * ---------------------------------------------------------------------------
 * Splits the card catalogue into sitemap files that search engines can read.
 *
 * A sitemap file holds at most 50,000 URLs, so card pages are listed across
 * many files under one sitemap index. Each file is a range of
 * `pack_draw_slots`, whose slots are dense per rarity (0..count-1): a file is
 * then one primary-key range scan, and the index needs only the six counters
 * in `pack_draw_counters`, never a count over millions of cards.
 *
 * Rarest cards come first. Only cards at or above `lowest` rarity are
 * listed (Legendary only for now, as a test of whether card pages bring
 * players), and `maxCards` caps the total: every crawled card page is a
 * function call on Vercel, and the Hobby plan pauses the whole site when
 * its monthly allowance runs out.
 */

import { RARITY_TIERS, type RarityTier } from '@/lib/scoring';

/** Card URLs per sitemap file (the protocol allows 50,000). */
export const CARD_SITEMAP_CHUNK = 25_000;

/** Card URLs listed when SITEMAP_MAX_CARDS is unset. */
export const DEFAULT_SITEMAP_MAX_CARDS = 100_000;

/** Lowest rarity listed when SITEMAP_LOWEST_RARITY is unset. */
export const DEFAULT_SITEMAP_LOWEST_RARITY: RarityTier = 'LEGENDARY';

/** Public pages that signed-out visitors (and crawlers) can open. */
export const STATIC_SITEMAP_PATHS = [
  '/',
  '/catalog',
  '/catalog/sets',
  '/legal/terms',
  '/legal/privacy',
  '/legal/notice',
] as const;

export interface CardSitemapPart {
  rarity: RarityTier;
  part: number;
  /** First slot, inclusive. */
  fromSlot: number;
  /** Last slot, exclusive. */
  toSlot: number;
}

const RAREST_FIRST = [...RARITY_TIERS].reverse();

function raritySlug(rarity: RarityTier): string {
  return rarity.toLowerCase().replace(/_/g, '-');
}

export function cardSitemapFile(part: Pick<CardSitemapPart, 'rarity' | 'part'>): string {
  return `cards-${raritySlug(part.rarity)}-${part.part}.xml`;
}

/** Reads SITEMAP_MAX_CARDS; a missing or malformed value means the default. */
export function sitemapMaxCards(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_SITEMAP_MAX_CARDS;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : DEFAULT_SITEMAP_MAX_CARDS;
}

/** Reads SITEMAP_LOWEST_RARITY (e.g. `ULTRA_RARE`); anything else means the default. */
export function sitemapLowestRarity(raw: string | undefined): RarityTier {
  const value = raw?.trim().toUpperCase().replace(/-/g, '_');
  return (RARITY_TIERS as readonly string[]).includes(value ?? '')
    ? (value as RarityTier)
    : DEFAULT_SITEMAP_LOWEST_RARITY;
}

/**
 * The sitemap files for the cards, rarest first, down to `lowest` rarity
 * and within `maxCards` slots.
 */
export function planCardSitemaps(
  counts: Partial<Record<RarityTier, number>>,
  maxCards: number,
  lowest: RarityTier = 'COMMON',
  chunk = CARD_SITEMAP_CHUNK,
): CardSitemapPart[] {
  const parts: CardSitemapPart[] = [];
  let budget = Math.max(0, Math.floor(maxCards));
  const floor = RARITY_TIERS.indexOf(lowest);
  for (const rarity of RAREST_FIRST) {
    if (RARITY_TIERS.indexOf(rarity) < floor) break;
    const total = Math.min(Math.max(0, Math.floor(counts[rarity] ?? 0)), budget);
    budget -= total;
    for (let from = 0, part = 0; from < total; from += chunk, part += 1) {
      parts.push({ rarity, part, fromSlot: from, toSlot: Math.min(from + chunk, total) });
    }
  }
  return parts;
}

export function findCardSitemap(parts: CardSitemapPart[], file: string): CardSitemapPart | null {
  return parts.find((part) => cardSitemapFile(part) === file) ?? null;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface SitemapEntry {
  loc: string;
  lastmod?: Date | null;
}

function entryXml(tag: 'url' | 'sitemap', entry: SitemapEntry): string {
  const lastmod = entry.lastmod ? `<lastmod>${entry.lastmod.toISOString()}</lastmod>` : '';
  return `<${tag}><loc>${escapeXml(entry.loc)}</loc>${lastmod}</${tag}>`;
}

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';

export function urlSetXml(entries: SitemapEntry[]): string {
  const body = entries.map((entry) => entryXml('url', entry)).join('\n');
  return `${XML_HEAD}<urlset xmlns="${NS}">\n${body}\n</urlset>\n`;
}

export function sitemapIndexXml(entries: SitemapEntry[]): string {
  const body = entries.map((entry) => entryXml('sitemap', entry)).join('\n');
  return `${XML_HEAD}<sitemapindex xmlns="${NS}">\n${body}\n</sitemapindex>\n`;
}

/** Sitemaps change at most a few times a day; let the CDN answer crawlers. */
export const SITEMAP_HEADERS = {
  'Content-Type': 'application/xml; charset=utf-8',
  'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
};
