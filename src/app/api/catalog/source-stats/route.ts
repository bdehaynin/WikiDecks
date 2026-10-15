import { unstable_cache } from 'next/cache';
import { NextResponse } from 'next/server';

import { getWikipediaArticleCount } from '@/lib/wikipedia';
import { getActiveSourceIndex } from '@/lib/server/catalogue-source-index';
import { isCatalogueBrowseReady } from '@/lib/server/catalogue-browse';

export const runtime = 'nodejs';

// Shared across visitors; only successful upstream results are cached.
const sourceStats = unstable_cache(
  async () => ({ articleCount: await getWikipediaArticleCount() }),
  ['english-wikipedia-article-count-v1'],
  { revalidate: 86_400 },
);

export async function GET() {
  try {
    const index = await getActiveSourceIndex();
    if (index) {
      return NextResponse.json(
        {
          ...(await sourceStats().catch(() => ({ articleCount: null }))),
          index: {
            browseReady: await isCatalogueBrowseReady(index.id),
            eligibleArticles: index.eligibleArticles,
            countByRarity: index.counts,
            windowStart: index.windowStart.toISOString().slice(0, 10),
            windowEnd: index.windowEnd.toISOString().slice(0, 10),
          },
        },
        { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=60' } },
      );
    }
    return NextResponse.json(await sourceStats(), {
      headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=86400' },
    });
  } catch {
    return NextResponse.json(
      { error: 'Wikipedia statistics are temporarily unavailable.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
