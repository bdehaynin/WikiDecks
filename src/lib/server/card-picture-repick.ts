import type { PoolClient } from 'pg';
import { articleImageFileName } from '@/lib/article-images';
import { screenCardPictures, type ScreenedCardRow } from '@/lib/server/card-picture-backfill';
import type { RarityTier } from '@/lib/scoring';
import { getFileArtworkBatch, getFilePageCategoriesBatch, getWikitextBatch } from '@/lib/wikipedia';

/** Cards per batch: their wikitext, one file list and one image-info request. */
export const CARD_PICTURE_REPICK_SIZE = 20;

/** Only pictures found through an article's file list carry this mark in their address. */
const FILE_LIST_PICTURE = '%utm_campaign=imageinfo%';

interface RepickRow extends ScreenedCardRow {
  imageUrl: string;
}

export interface CardPictureRepickOptions {
  rarities: readonly RarityTier[];
  dryRun?: boolean;
  limit?: number;
  afterId?: string;
  wikitext?: typeof getWikitextBatch;
  pictures?: typeof getFileArtworkBatch;
  fileCategories?: typeof getFilePageCategoriesBatch;
  onChange?: (change: { wikiTitle: string; from: string | null; to: string | null }) => void;
  onBatch?: (progress: { checked: number; changed: number; lastId: string }) => void;
}

/**
 * Chooses again the picture of cards whose article has no lead image. Until 2027-01-02 the
 * importer took the alphabetically first file of the article; it now takes the first one the
 * article shows. A card whose article now gives no picture keeps the one it has, and the
 * UPDATE checks the old address again: safe while the importer runs, and to stop and rerun.
 */
export async function repickCardPictures(
  client: Pick<PoolClient, 'query'>,
  options: CardPictureRepickOptions,
): Promise<{ checked: number; changed: number; unread: number; lastId: string | null }> {
  const wikitext = options.wikitext ?? getWikitextBatch;
  const pictures = options.pictures ?? getFileArtworkBatch;
  const fileCategories = options.fileCategories ?? getFilePageCategoriesBatch;
  let lastId = options.afterId ?? '';
  let checked = 0;
  let changed = 0;
  /** Cards whose article Wikipedia did not give (an outage, a renamed article). */
  let unread = 0;
  // The ids first, through the rarity index: paging by id would read the whole table to find
  // the few cards of the rare tiers.
  const { rows: candidates } = await client.query<{ id: string }>(
    `SELECT id FROM cards
      WHERE rarity = ANY($1::text[]::"Rarity"[]) AND id > $2
        AND "customImageUrl" IS NULL AND "imageUrl" LIKE $3
      ORDER BY id LIMIT $4`,
    [options.rarities, lastId, FILE_LIST_PICTURE, options.limit ?? null],
  );
  for (let start = 0; start < candidates.length; start += CARD_PICTURE_REPICK_SIZE) {
    const ids = candidates.slice(start, start + CARD_PICTURE_REPICK_SIZE).map(({ id }) => id);
    const { rows } = await client.query<RepickRow>(
      `SELECT id, "wikiTitle", "imageUrl", snippet, extract, categories, "isSensitive"
         FROM cards
        WHERE id = ANY($1::text[]) AND "customImageUrl" IS NULL AND "imageUrl" IS NOT NULL`,
      [ids],
    );
    const texts = await wikitext(rows.map((row) => row.wikiTitle));
    const found = await pictures([...texts].map(([title, text]) => ({ title, wikitext: text })));
    unread += rows.filter((row) => !found.has(row.wikiTitle)).length;
    const withPicture = rows.flatMap((row) => {
      const picture = found.get(row.wikiTitle);
      return picture && articleImageFileName(picture.url) !== articleImageFileName(row.imageUrl)
        ? [{ row, picture }]
        : [];
    });
    if (withPicture.length > 0) {
      const updates = await screenCardPictures(withPicture, fileCategories);
      for (const { row, url } of updates)
        options.onChange?.({
          wikiTitle: row.wikiTitle,
          from: articleImageFileName(row.imageUrl),
          to: articleImageFileName(url),
        });
      if (options.dryRun) changed += updates.length;
      else {
        const result = await client.query(
          `UPDATE cards SET "imageUrl" = batch.url, "isSensitive" = batch.sensitive
             FROM unnest($1::text[], $2::text[], $3::boolean[], $4::text[])
               AS batch(id, url, sensitive, previous)
            WHERE cards.id = batch.id AND cards."customImageUrl" IS NULL
              AND cards."imageUrl" = batch.previous`,
          [
            updates.map((update) => update.row.id),
            updates.map((update) => update.url),
            updates.map((update) => update.sensitive),
            updates.map((update) => update.row.imageUrl),
          ],
        );
        changed += result.rowCount ?? 0;
      }
    }
    checked += ids.length;
    lastId = ids.at(-1)!;
    options.onBatch?.({ checked, changed, lastId });
  }
  return { checked, changed, unread, lastId: lastId || null };
}
