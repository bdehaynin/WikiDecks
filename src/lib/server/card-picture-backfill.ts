import type { PoolClient } from 'pg';
import { CARD_MAP_PATH } from '@/lib/card-map';
import { isSensitiveArticle, showsUndressedMinor } from '@/lib/sensitivity';
import { isArticleImage } from '@/lib/article-images';
import { getFilePageCategoriesBatch, getWikidataArtwork } from '@/lib/wikipedia';

/** Cards per batch: one Wikidata request and one Commons screening request. */
export const CARD_PICTURE_BATCH_SIZE = 50;

export interface ScreenedCardRow {
  id: string;
  wikiTitle: string;
  snippet: string;
  extract: string;
  categories: string[];
  isSensitive: boolean;
}

interface CandidateRow extends ScreenedCardRow {
  wikibaseItem: string;
}

interface CardPicture {
  url: string;
  fileName: string;
}

/**
 * Puts new pictures through the same file-category screening as an imported one: withheld
 * pictures are dropped, a card that screens as sensitive is blurred, and a blurred card stays
 * blurred.
 */
export async function screenCardPictures<Row extends ScreenedCardRow>(
  withPicture: ReadonlyArray<{ row: Row; picture: CardPicture }>,
  fileCategories: typeof getFilePageCategoriesBatch,
): Promise<Array<{ row: Row; url: string; sensitive: boolean }>> {
  const categories = await fileCategories(withPicture.map(({ picture }) => picture.fileName));
  return withPicture
    .filter(
      ({ picture }) =>
        isArticleImage(picture.fileName) && !showsUndressedMinor(categories.get(picture.fileName)),
    )
    .map(({ row, picture }) => ({
      row,
      url: picture.url,
      sensitive:
        row.isSensitive ||
        isSensitiveArticle({
          wikiTitle: row.wikiTitle,
          description: row.snippet,
          extract: row.extract,
          categories: row.categories,
          fileCategories: categories.get(picture.fileName) ?? [],
          fileName: picture.fileName,
        }),
    }));
}

export interface CardPictureBackfillOptions {
  dryRun?: boolean;
  limit?: number;
  afterId?: string;
  pictures?: typeof getWikidataArtwork;
  fileCategories?: typeof getFilePageCategoriesBatch;
  onBatch?: (progress: { checked: number; pictured: number; lastId: string }) => void;
}

/**
 * Gives cards with no picture (a letter or a locator map) their Wikidata item's picture,
 * 50 cards at a time. Each new picture goes through the same file-category screening as an
 * imported one; a card that screens as sensitive is blurred, and a blurred card stays
 * blurred. The UPDATE checks the artwork again, so a card that gained a picture meanwhile
 * is left alone: safe while the importer runs, and safe to stop and rerun.
 */
export async function backfillCardPictures(
  client: Pick<PoolClient, 'query'>,
  options: CardPictureBackfillOptions = {},
): Promise<{ checked: number; pictured: number; lastId: string | null }> {
  const pictures = options.pictures ?? getWikidataArtwork;
  const fileCategories = options.fileCategories ?? getFilePageCategoriesBatch;
  let lastId = options.afterId ?? '';
  let checked = 0;
  let pictured = 0;
  for (;;) {
    const size = Math.min(
      CARD_PICTURE_BATCH_SIZE,
      options.limit === undefined ? CARD_PICTURE_BATCH_SIZE : options.limit - checked,
    );
    if (size <= 0) break;
    const { rows } = await client.query<CandidateRow>(
      `SELECT id, "wikiTitle", "wikibaseItem", snippet, extract, categories, "isSensitive"
         FROM cards
        WHERE id > $1 AND "customImageUrl" IS NULL AND "wikibaseItem" IS NOT NULL
          AND ("imageUrl" IS NULL OR "imageUrl" LIKE $3)
        ORDER BY id LIMIT $2`,
      [lastId, size, `${CARD_MAP_PATH}%`],
    );
    if (rows.length === 0) break;
    const found = await pictures(rows.map((row) => row.wikibaseItem));
    const withPicture = rows.flatMap((row) => {
      const picture = found.get(row.wikibaseItem);
      return picture ? [{ row, picture }] : [];
    });
    if (withPicture.length > 0) {
      const updates = await screenCardPictures(withPicture, fileCategories);
      if (!options.dryRun) {
        const result = await client.query(
          `UPDATE cards SET "imageUrl" = batch.url, "isSensitive" = batch.sensitive
             FROM unnest($1::text[], $2::text[], $3::boolean[]) AS batch(id, url, sensitive)
            WHERE cards.id = batch.id AND cards."customImageUrl" IS NULL
              AND (cards."imageUrl" IS NULL OR cards."imageUrl" LIKE $4)`,
          [
            updates.map((update) => update.row.id),
            updates.map((update) => update.url),
            updates.map((update) => update.sensitive),
            `${CARD_MAP_PATH}%`,
          ],
        );
        pictured += result.rowCount ?? 0;
      } else pictured += updates.length;
    }
    checked += rows.length;
    lastId = rows.at(-1)!.id;
    options.onBatch?.({ checked, pictured, lastId });
  }
  return { checked, pictured, lastId: lastId || null };
}
