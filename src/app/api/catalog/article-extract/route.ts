import { NextResponse } from 'next/server';
import { z } from 'zod';
import { LEADS_PER_READ, TITLE_SEPARATOR } from '@/lib/article-leads';
import { getArticleExtracts } from '@/lib/wikipedia';
import { waitForWikipedia } from '@/lib/with-deadline';

import { clientIpFromHeaders } from '@/lib/rate-limit';
import { articleReadLimiter } from '@/lib/server/shared-rate-limit';

export const runtime = 'nodejs';

/** Past this, the card shows its short description and the page may ask again. */
const MAX_WAIT_MS = 8_000;

const titlesSchema = z
  .string()
  .transform((value) => value.split(TITLE_SEPARATOR))
  .pipe(z.array(z.string().trim().min(1).max(255)).max(LEADS_PER_READ));

/** `?titles=Kenya|Violin`: the opening text of up to 20 articles, by title. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  // `title` is what pages opened before the texts were grouped still send.
  const single = searchParams.get('title');
  const parsed = titlesSchema.safeParse(searchParams.get('titles') ?? single);
  if (!parsed.success) {
    return NextResponse.json({ error: 'A valid article title is required.' }, { status: 400 });
  }

  if (!articleReadLimiter.attempt(clientIpFromHeaders(request.headers)).allowed)
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  try {
    const extracts = await waitForWikipedia<Record<string, string> | null>(
      () => getArticleExtracts(parsed.data),
      MAX_WAIT_MS,
      null,
    );
    if (!extracts)
      return NextResponse.json({ error: 'Could not load this article text.' }, { status: 503 });
    const [title = ''] = parsed.data;
    return NextResponse.json(
      searchParams.has('titles') ? { extracts } : { title, extract: extracts[title] ?? '' },
      {
        headers: {
          'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
        },
      },
    );
  } catch (error) {
    console.error('[catalog/article-extract] failed', error);
    return NextResponse.json({ error: 'Could not load this article text.' }, { status: 502 });
  }
}
