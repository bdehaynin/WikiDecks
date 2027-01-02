import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isInterfaceGraphic } from '@/lib/article-images';
import { sameForEveryone } from '@/lib/server/board-cache';
import { typedText } from '@/lib/search-text';
import { browseCatalogue, CatalogueCursorError } from '@/lib/server/catalogue-browse';
import { prisma } from '@/lib/prisma';
import { CARD_FACE_SELECT } from '@/lib/server/card-face-select';
import { computePower, RARITY_LABELS, RARITY_SLUGS, RARITY_TIERS } from '@/lib/scoring';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { cardSummary } from '@/lib/card-summary';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const querySchema = z.object({
  // A pasted text may be long: its start is searched, rather than nothing.
  q: z
    .string()
    .default('')
    .transform((value) => typedText(value).slice(0, 200)),
  sort: z.enum(['best', 'rarity', 'name-asc', 'name-desc', 'atk-asc', 'atk-desc']).default('best'),
  limit: z.coerce.number().int().min(1).max(100).default(60),
  cursor: z.string().max(8000).optional(),
  rarities: z
    .string()
    .default('')
    .transform((value) => (value ? value.split(',') : []))
    .pipe(z.array(z.enum(RARITY_TIERS)).max(6)),
});
export async function GET(request: Request) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success)
    return NextResponse.json({ error: 'Invalid catalog filters.' }, { status: 400 });
  try {
    const page = await browseCatalogue(parsed.data);
    if (!page)
      return NextResponse.json({ error: 'The full catalog is not ready yet.' }, { status: 503 });
    const known = await prisma.card.findMany({
      where: {
        OR: [
          {
            wikiTitle: { in: page.articles.map((article) => article.wikiTitle) },
            statsSourceIndexId: page.snapshotId,
          },
          // Found among the cards themselves, so its rarity is the card's own.
          {
            wikiTitle: {
              in: page.articles.flatMap((article) => (article.pageId < 0 ? article.wikiTitle : [])),
            },
          },
        ],
      },
      select: CARD_FACE_SELECT,
    });
    // Shown only for an article with no card yet: a card brings its own picture and text.
    const have = new Set(known.map((card) => card.wikiTitle));
    const cardless = page.articles.flatMap((article) =>
      article.pageId > 0 && !have.has(article.wikiTitle) ? article.pageId : [],
    );
    const previews = cardless.length
      ? await prisma.$queryRawUnsafe<
          { page_id: number; snippet: string; image_url: string | null; is_sensitive: boolean }[]
        >(
          'SELECT page_id,snippet,image_url,is_sensitive FROM catalogue_article_previews WHERE snapshot_id=$1 AND page_id=ANY($2::int[])',
          page.snapshotId,
          cardless,
        )
      : [];
    const previewByPage = new Map(
      previews.map((row) => [
        row.page_id,
        {
          snippet: row.snippet,
          imageUrl: row.image_url && !isInterfaceGraphic(row.image_url) ? row.image_url : null,
          isSensitive: row.is_sensitive,
        },
      ]),
    );
    const cards = new Map(
      known.map((card) => [
        card.wikiTitle,
        {
          ...card,
          snippet: cardSummary(card.snippet),
          imageUrl: resolveCardImage(card).url,
          rarityLabel: RARITY_LABELS[card.rarity],
          raritySlug: RARITY_SLUGS[card.rarity],
          power: computePower(card.atk, card.def, card.rarity),
        },
      ]),
    );
    return NextResponse.json(
      {
        ...page,
        articles: page.articles.map((article) => ({
          ...article,
          card: cards.get(article.wikiTitle) ?? null,
          preview: previewByPage.get(article.pageId) ?? null,
        })),
      },
      sameForEveryone(60),
    );
  } catch (error) {
    if (error instanceof CatalogueCursorError)
      return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('[catalog/index] failed', error);
    return NextResponse.json({ error: 'Could not load the full catalog.' }, { status: 503 });
  }
}
