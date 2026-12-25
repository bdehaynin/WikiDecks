import type { MetadataRoute } from 'next';

import { isIndexable, siteOrigin } from '@/lib/site';

/**
 * Production invites crawlers to the public pages and the sitemap; every
 * Preview and local copy turns them away, so only wiki-decks.com is indexed.
 */
export default function robots(): MetadataRoute.Robots {
  if (!isIndexable()) return { rules: { userAgent: '*', disallow: '/' } };
  const origin = siteOrigin();
  return {
    // The catalog and set pages fill in from these reads; without them they index empty.
    rules: {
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
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
