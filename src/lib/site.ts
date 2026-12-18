/**
 * lib/site.ts
 * ---------------------------------------------------------------------------
 * The public origin used in canonical links, sitemaps and link previews.
 *
 * Production always names the apex domain (www and wiki-decks.vercel.app
 * redirect to it), so search engines index one address per page. Previews
 * name their own deployment URL and are kept out of search by robots.ts.
 */

export const PRODUCTION_ORIGIN = 'https://wiki-decks.com';

type SiteEnv = Partial<
  Record<'NEXT_PUBLIC_SITE_URL' | 'VERCEL_ENV' | 'VERCEL_URL' | 'NEXTAUTH_URL', string>
>;

function clean(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

export function siteOrigin(env: SiteEnv = process.env): string {
  if (env.NEXT_PUBLIC_SITE_URL?.trim()) return clean(env.NEXT_PUBLIC_SITE_URL);
  if (env.VERCEL_ENV === 'production') return PRODUCTION_ORIGIN;
  if (env.VERCEL_URL?.trim()) return `https://${clean(env.VERCEL_URL)}`;
  if (env.NEXTAUTH_URL?.trim()) return clean(env.NEXTAUTH_URL);
  return 'http://localhost:3000';
}

/** Only the production site may be indexed; Previews and local copies are not. */
export function isIndexable(env: SiteEnv = process.env): boolean {
  return env.VERCEL_ENV === 'production';
}
