import type { MetadataRoute } from 'next';

import { isIndexable, siteOrigin } from '@/lib/site';

/**
 * Robots of marketing tools that map the web for their own customers. They bring no players, yet
 * each card page they open is built for them: on 2026-12-31 one of them was the site's most
 * frequent visitor. Search engines and AI assistants stay welcome.
 */
const MARKETING_ROBOTS = [
  'SemrushBot',
  'AhrefsBot',
  'MJ12bot',
  'DotBot',
  'BLEXBot',
  'DataForSeoBot',
];

/**
 * Production invites crawlers to the public pages and the sitemap; every
 * Preview and local copy turns them away, so only wiki-decks.com is indexed.
 */
export default function robots(): MetadataRoute.Robots {
  if (!isIndexable()) return { rules: { userAgent: '*', disallow: '/' } };
  const origin = siteOrigin();
  return {
    // The catalog and set pages fill in from these reads; without them they index empty.
    rules: [
      {
        userAgent: '*',
        allow: [
          '/',
          '/api/catalog$',
          '/api/catalog?',
          '/api/catalog/index?',
          '/api/collections/sets',
        ],
        disallow: ['/api/'],
      },
      { userAgent: MARKETING_ROBOTS, disallow: '/' },
    ],
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
