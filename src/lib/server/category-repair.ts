import type { PoolClient } from 'pg';
import { isMaintenanceCategory, primaryCategoryFor } from '@/lib/categories/popular';
import {
  getSubjectCategories,
  MAX_PERSISTED_CATEGORIES,
  SUBJECT_CATEGORY_BATCH_SIZE,
} from '@/lib/wikipedia';

/** Cards read per page while looking for damaged ones. */
export const CATEGORY_REPAIR_SCAN_SIZE = 2_000;

/**
 * What another writer, such as the importer, can cause; the statement is simply run again. 57014 is
 * a save that passed the role's 15 s limit: one in thousands does, and each used to end a run.
 */
const RETRYABLE = new Set(['40P01', '40001', '57014']);
const MAX_ATTEMPTS = 5;

export interface RepairCandidate {
  id: string;
  wikiTitle: string;
  categories: string[];
  primaryCategory: string | null;
}

export interface CategoryRepairOptions {
  dryRun?: boolean;
  /** Stop after this many damaged cards. */
  limit?: number;
  afterId?: string;
  /** Only cards of these rarities. */
  rarities?: readonly string[];
  /** Run a plain (non-locking) VACUUM after this many rewritten cards. 0 disables. */
  vacuumEvery?: number;
  subjects?: typeof getSubjectCategories;
  onBatch?: (progress: CategoryRepairResult) => void;
}

export interface CategoryRepairResult {
  scanned: number;
  damaged: number;
  repaired: number;
  lastId: string | null;
}

/**
 * True when a card may have lost subjects. Imports used to keep an article's first 20 categories
 * in alphabetical order, with the housekeeping ones mixed in, so "Palermo" kept 20 "Articles
 * with..." and nothing about Sicily. A full list is whole only if every subject comes first, and
 * not merely because the alphabet put them there: "Kenya" kept "1963 establishments in Africa",
 * then 19 "All..." and "Articles...", and lost "Countries in Africa".
 */
export function mayHaveLostSubjects(categories: readonly string[]): boolean {
  if (categories.length === 0) return true;
  if (categories.length < MAX_PERSISTED_CATEGORIES) return false;
  const housekeeping = categories.map(isMaintenanceCategory);
  const first = housekeeping.indexOf(true);
  if (first < 0) return false;
  const lastSubject = housekeeping.lastIndexOf(false);
  return first === 0 || lastSubject > first || categories[lastSubject]! < categories[first]!;
}

/**
 * Gives cards back the subjects an earlier import cut off, and a main category to cards that
 * have none but could. The triggers on `cards` then put them in their themed packs and contests.
 *
 * Cards are rewritten 50 at a time, each batch its own statement, with a plain VACUUM now and
 * then so the table does not swell. A card changed meanwhile is left alone: safe while the
 * importer runs, and safe to stop and rerun, since a repaired card no longer looks damaged. The blur is not touched.
 */
export async function repairCategories(
  client: Pick<PoolClient, 'query'>,
  options: CategoryRepairOptions = {},
): Promise<CategoryRepairResult> {
  const { dryRun = false, limit = Infinity, rarities, vacuumEvery = 100_000 } = options;
  const subjects = options.subjects ?? getSubjectCategories;
  const progress: CategoryRepairResult = {
    scanned: 0,
    damaged: 0,
    repaired: 0,
    lastId: options.afterId ?? null,
  };
  let sinceVacuum = 0;

  async function store(rows: Array<RepairCandidate & { fixed: string[]; primary: string | null }>) {
    const changes = rows
      .map((row) => ({
        id: row.id,
        stored: row.categories,
        fixed: row.fixed,
        primary: row.primary,
        changed:
          row.primary !== row.primaryCategory ||
          row.fixed.length !== row.categories.length ||
          row.fixed.some((name, index) => name !== row.categories[index]),
      }))
      .filter((row) => row.changed);
    if (changes.length === 0) return;
    if (dryRun) {
      progress.repaired += changes.length;
      return;
    }
    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await client.query(
          `UPDATE cards SET categories = batch.fixed, "primaryCategory" = batch.primary
             FROM jsonb_to_recordset($1::jsonb)
                  AS batch(id text, stored text[], fixed text[], "primary" text)
            WHERE cards.id = batch.id AND cards.categories = batch.stored`,
          [
            JSON.stringify(
              changes.map(({ id, stored, fixed, primary }) => ({ id, stored, fixed, primary })),
            ),
          ],
        );
        progress.repaired += result.rowCount ?? 0;
        sinceVacuum += result.rowCount ?? 0;
        break;
      } catch (error) {
        const code = (error as { code?: string }).code ?? '';
        if (!RETRYABLE.has(code) || attempt >= MAX_ATTEMPTS) throw error;
      }
    }
    if (vacuumEvery > 0 && sinceVacuum >= vacuumEvery) {
      await client.query('VACUUM (ANALYZE) cards');
      sinceVacuum = 0;
    }
  }

  for (;;) {
    const { rows } = await client.query<RepairCandidate>(
      `SELECT id, "wikiTitle", categories, "primaryCategory" FROM cards
        WHERE id > $1 AND ($3::text[] IS NULL OR rarity::text = ANY($3))
        ORDER BY id LIMIT $2`,
      [progress.lastId ?? '', CATEGORY_REPAIR_SCAN_SIZE, rarities ? [...rarities] : null],
    );
    if (rows.length === 0) return progress;
    // In id order, so that `lastId` is always a safe place to start again from.
    for (let start = 0; start < rows.length;) {
      const lost: RepairCandidate[] = [];
      const noMain: RepairCandidate[] = [];
      let end = start;
      while (
        end < rows.length &&
        lost.length < SUBJECT_CATEGORY_BATCH_SIZE &&
        progress.damaged + lost.length + noMain.length < limit
      ) {
        const row = rows[end]!;
        if (mayHaveLostSubjects(row.categories)) lost.push(row);
        else if (row.primaryCategory === null && primaryCategoryFor(row.categories, new Map()))
          noMain.push(row);
        end += 1;
      }
      const found = lost.length
        ? await subjects(lost.map((row) => row.wikiTitle))
        : new Map<string, string[]>();
      await store([
        ...lost.flatMap((row) => {
          const names = found.get(row.wikiTitle);
          if (!names) return [];
          // The main category stays, unless readers do not see it on the article.
          const primary = names.includes(row.primaryCategory ?? '')
            ? row.primaryCategory
            : primaryCategoryFor(names, new Map());
          return [{ ...row, fixed: names.slice(0, MAX_PERSISTED_CATEGORIES), primary }];
        }),
        ...noMain.map((row) => ({
          ...row,
          fixed: row.categories,
          primary: primaryCategoryFor(row.categories, new Map()),
        })),
      ]);
      progress.scanned += end - start;
      progress.damaged += lost.length + noMain.length;
      if (end > start) progress.lastId = rows[end - 1]!.id;
      start = end;
      options.onBatch?.({ ...progress });
      if (progress.damaged >= limit) return progress;
    }
  }
}
