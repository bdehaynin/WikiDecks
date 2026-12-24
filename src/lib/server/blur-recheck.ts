import type { PoolClient } from 'pg';
import { articleImageFileName } from '@/lib/article-images';
import { isSensitiveArticle } from '@/lib/sensitivity';
import { getFilePageCategoriesBatch } from '@/lib/wikipedia';

/** Blurred cards per batch: at most one Commons and one Wikipedia request. */
export const BLUR_RECHECK_BATCH_SIZE = 50;

interface BlurredRow {
  id: string;
  wikiTitle: string;
  snippet: string;
  extract: string | null;
  categories: string[];
  imageUrl: string | null;
}

export interface BlurRecheckOptions {
  dryRun?: boolean;
  limit?: number;
  afterId?: string;
  fileCategories?: typeof getFilePageCategoriesBatch;
  onBatch?: (progress: { checked: number; cleared: number; lastId: string }) => void;
}

/**
 * Judges the blurred cards again after the blur rule (`isSensitiveArticle`)
 * became narrower, and clears the ones it no longer covers. Cards are never
 * blurred here. A picture whose categories can't be read keeps its blur. Safe
 * while the importer runs, and safe to stop and rerun.
 */
export async function recheckBlurredCards(
  client: Pick<PoolClient, 'query'>,
  options: BlurRecheckOptions = {},
): Promise<{ checked: number; cleared: number; lastId: string | null; clearedTitles: string[] }> {
  const fileCategories = options.fileCategories ?? getFilePageCategoriesBatch;
  const clearedTitles: string[] = [];
  let lastId = options.afterId ?? '';
  let checked = 0;
  for (;;) {
    const size = Math.min(
      BLUR_RECHECK_BATCH_SIZE,
      options.limit === undefined ? BLUR_RECHECK_BATCH_SIZE : options.limit - checked,
    );
    if (size <= 0) break;
    const { rows } = await client.query<BlurredRow>(
      `SELECT id, "wikiTitle", snippet, extract, categories,
              COALESCE("customImageUrl", "imageUrl") AS "imageUrl"
         FROM cards
        WHERE id > $1 AND "isSensitive"
        ORDER BY id LIMIT $2`,
      [lastId, size],
    );
    if (rows.length === 0) break;
    const article = (row: BlurredRow) => ({
      wikiTitle: row.wikiTitle,
      description: row.snippet,
      extract: row.extract,
      categories: row.categories,
    });
    const candidates = rows
      .filter((row) => !isSensitiveArticle(article(row)))
      .map((row) => ({
        row,
        // Letters and locator maps have no picture to judge.
        fileName: row.imageUrl?.startsWith('https://') ? articleImageFileName(row.imageUrl) : null,
        hasPicture: row.imageUrl?.startsWith('https://') ?? false,
      }));
    const names = candidates.flatMap(({ fileName }) => (fileName ? [fileName] : []));
    const categories = names.length ? await fileCategories(names) : new Map<string, string[]>();
    const cleared = candidates.filter(({ row, fileName, hasPicture }) => {
      if (!hasPicture) return true;
      const found = fileName ? (categories.get(fileName) ?? []) : [];
      return (
        found.length > 0 &&
        !isSensitiveArticle({ ...article(row), fileCategories: found, fileName })
      );
    });
    if (cleared.length > 0 && !options.dryRun) {
      await client.query(
        `UPDATE cards SET "isSensitive" = false WHERE id = ANY($1::text[]) AND "isSensitive"`,
        [cleared.map(({ row }) => row.id)],
      );
    }
    clearedTitles.push(...cleared.map(({ row }) => row.wikiTitle));
    checked += rows.length;
    lastId = rows.at(-1)!.id;
    options.onBatch?.({ checked, cleared: clearedTitles.length, lastId });
  }
  return { checked, cleared: clearedTitles.length, lastId: lastId || null, clearedTitles };
}
