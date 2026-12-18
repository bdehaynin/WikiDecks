import { siteOrigin } from '@/lib/site';
import {
  cardSitemapFile,
  planCardSitemaps,
  SITEMAP_HEADERS,
  sitemapIndexXml,
  sitemapLowestRarity,
  sitemapMaxCards,
} from '@/lib/sitemap';
import { getCardCountsByRarity } from '@/lib/server/sitemap';

export const dynamic = 'force-dynamic';

/** Sitemap index: the public pages, then the card files, rarest first. */
export async function GET() {
  const origin = siteOrigin();
  const parts = planCardSitemaps(
    await getCardCountsByRarity(),
    sitemapMaxCards(process.env.SITEMAP_MAX_CARDS),
    sitemapLowestRarity(process.env.SITEMAP_LOWEST_RARITY),
  );
  const files = ['pages.xml', ...parts.map(cardSitemapFile)];
  return new Response(
    sitemapIndexXml(files.map((file) => ({ loc: `${origin}/sitemaps/${file}` }))),
    { headers: SITEMAP_HEADERS },
  );
}
