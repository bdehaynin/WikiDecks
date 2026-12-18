import { isShareableCardId } from '@/lib/share';
import { siteOrigin } from '@/lib/site';
import {
  findCardSitemap,
  planCardSitemaps,
  SITEMAP_HEADERS,
  sitemapLowestRarity,
  sitemapMaxCards,
  STATIC_SITEMAP_PATHS,
  urlSetXml,
} from '@/lib/sitemap';
import { getCardCountsByRarity, getCardSitemapRows } from '@/lib/server/sitemap';

export const dynamic = 'force-dynamic';

/** One sitemap file named in `/sitemap.xml`: `pages.xml` or `cards-<rarity>-<n>.xml`. */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const origin = siteOrigin();

  if (file === 'pages.xml') {
    return new Response(
      urlSetXml(STATIC_SITEMAP_PATHS.map((path) => ({ loc: `${origin}${path}` }))),
      {
        headers: SITEMAP_HEADERS,
      },
    );
  }

  if (!/^cards-[a-z-]+-\d+\.xml$/.test(file)) return new Response('Not found', { status: 404 });
  const parts = planCardSitemaps(
    await getCardCountsByRarity(),
    sitemapMaxCards(process.env.SITEMAP_MAX_CARDS),
    sitemapLowestRarity(process.env.SITEMAP_LOWEST_RARITY),
  );
  const part = findCardSitemap(parts, file);
  if (!part) return new Response('Not found', { status: 404 });

  // Only ids that have a card page (older test rows use other id shapes).
  const rows = (await getCardSitemapRows(part)).filter((row) => isShareableCardId(row.id));
  return new Response(
    urlSetXml(rows.map((row) => ({ loc: `${origin}/card/${row.id}`, lastmod: row.updatedAt }))),
    { headers: SITEMAP_HEADERS },
  );
}
