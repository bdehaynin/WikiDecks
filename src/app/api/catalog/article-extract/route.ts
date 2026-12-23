import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getArticleExtract } from '@/lib/wikipedia';

import { clientIpFromHeaders } from '@/lib/rate-limit';
import { articleReadLimiter } from '@/lib/server/shared-rate-limit';

export const runtime = 'nodejs';

const titleSchema = z.string().trim().min(1).max(255);

export async function GET(request: Request) {
  const parsed = titleSchema.safeParse(new URL(request.url).searchParams.get('title'));
  if (!parsed.success) {
    return NextResponse.json({ error: 'A valid article title is required.' }, { status: 400 });
  }

  if (!articleReadLimiter.attempt(clientIpFromHeaders(request.headers)).allowed)
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  try {
    const extract = await getArticleExtract(parsed.data);
    return NextResponse.json(
      { title: parsed.data, extract },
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
