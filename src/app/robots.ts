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
    rules: { userAgent: '*', allow: '/', disallow: ['/api/'] },
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
