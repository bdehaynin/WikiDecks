/**
 * lib/card-seo.ts
 * ---------------------------------------------------------------------------
 * Search-facing text for the public card page (`/card/<id>`): the title and
 * description search results show, and the schema.org data that tells
 * search engines the page is about a Wikipedia topic and credits the
 * article under its CC BY-SA licence.
 */

import { withoutEmptyBrackets } from '@/lib/card-summary';
import type { DisplayCard } from '@/lib/card-types';

export const WIKIPEDIA_TEXT_LICENSE = 'https://creativecommons.org/licenses/by-sa/4.0/';

export function summarize(text: string, max = 160): string {
  const clean = withoutEmptyBrackets(text).replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

type SeoCard = Pick<DisplayCard, 'id' | 'displayTitle' | 'rarityLabel' | 'snippet' | 'pageUrl'>;

/** "<Topic> card · Legendary" (the layout appends " · WikiDecks"). */
export function cardPageTitle(card: SeoCard): string {
  return `${card.displayTitle} card · ${card.rarityLabel}`;
}

/** "an Ultra Rare card", "a Legendary card". */
export function aRarityCard(rarityLabel: string): string {
  return `${/^[aeiou]/i.test(rarityLabel) ? 'an' : 'a'} ${rarityLabel} card`;
}

/** Also the text under the link in chat apps: no attack or defense, which mean nothing to a newcomer. */
export function cardPageDescription(card: SeoCard): string {
  const lead = summarize(card.snippet, 100);
  return `${card.displayTitle} is ${aRarityCard(card.rarityLabel)} on WikiDecks, the trading card game made from Wikipedia.${lead ? ` ${lead}` : ''}`;
}

/** schema.org JSON-LD for the card page. */
export function cardStructuredData(card: SeoCard, origin: string, siteName: string) {
  const url = `${origin}/card/${card.id}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': url,
    url,
    name: `${card.displayTitle} · ${card.rarityLabel} card`,
    description: cardPageDescription(card),
    inLanguage: 'en',
    isPartOf: { '@type': 'WebSite', name: siteName, url: origin },
    about: {
      '@type': 'Thing',
      name: card.displayTitle,
      ...(card.pageUrl ? { sameAs: card.pageUrl } : {}),
    },
    ...(card.pageUrl
      ? {
          isBasedOn: {
            '@type': 'Article',
            name: card.displayTitle,
            url: card.pageUrl,
            publisher: { '@type': 'Organization', name: 'Wikipedia' },
            license: WIKIPEDIA_TEXT_LICENSE,
          },
        }
      : {}),
  };
}

/** schema.org JSON-LD for the landing page: the name and logo a search engine shows for the site. */
export function siteStructuredData(origin: string, siteName: string) {
  const url = `${origin}/`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: siteName, alternateName: ['Wiki Decks', 'wiki-decks.com'], url },
      { '@type': 'Organization', name: siteName, url, logo: `${origin}/icons/icon-512.png` },
    ],
  };
}

/**
 * JSON for a `<script type="application/ld+json">`. `<` is escaped so a
 * title can never close the script tag.
 */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
