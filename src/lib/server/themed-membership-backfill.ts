/**
 * lib/server/themed-membership-backfill.ts
 * ---------------------------------------------------------------------------
 * Recompute themed pack memberships for existing cards in small batches.
 *
 * Memberships are derived by the `cards_assign_themed_pack_memberships`
 * trigger whenever `categories` is written, so a backfill rewrites
 * `categories` onto itself. Doing that for the whole table in one statement
 * leaves a dead copy of every row until vacuum runs: this is what grew the
 * production `cards` table to 5 GB for 0.6 GB of live rows. Small batches,
 * each its own transaction, with a plain VACUUM every so often, let Postgres
 * reuse the space as it goes and never lock more than one batch of rows.
 */

/** The subset of a `pg` client this needs (autocommit: one transaction per call). */
export interface BackfillClient {
  query<Row = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: Row[]; rowCount: number | null }>;
}

export interface BackfillOptions {
  batchSize?: number;
  /** Run a plain (non-locking) VACUUM after this many rewritten rows. 0 disables. */
  vacuumEvery?: number;
  onProgress?: (rewritten: number) => void;
}

/**
 * Rewrite, in id order, every card with categories whose memberships were not
 * computed for `activeVersion`. Resumable: a rerun skips rows already done.
 * Returns the number of rows rewritten.
 */
export async function backfillThemedMemberships(
  client: BackfillClient,
  activeVersion: string,
  { batchSize = 2_000, vacuumEvery = 200_000, onProgress }: BackfillOptions = {},
): Promise<number> {
  let afterId = '';
  let rewritten = 0;
  let sinceVacuum = 0;
  for (;;) {
    // Keyset paging on the primary key: cards whose categories all normalise
    // away keep a null version, and must not be picked up again forever.
    const result = await client.query<{ rewritten: number; last_id: string | null }>(
      `WITH batch AS (
         SELECT "id" FROM "cards"
         WHERE "id" > $2
           AND cardinality("categories") > 0
           AND "themeAssignmentVersion" IS DISTINCT FROM $1
         ORDER BY "id"
         LIMIT $3
       )
       , updated AS (
         UPDATE "cards" AS card SET "categories" = card."categories"
         FROM batch WHERE card."id" = batch."id"
         RETURNING card."id"
       )
       SELECT (SELECT count(*) FROM updated)::int AS rewritten,
              (SELECT max("id") FROM batch) AS last_id`,
      [activeVersion, afterId, batchSize],
    );
    const row = result.rows[0];
    // The last id comes from Postgres so paging follows its collation.
    if (!row?.last_id) return rewritten;
    afterId = row.last_id;
    rewritten += row.rewritten;
    sinceVacuum += row.rewritten;
    onProgress?.(rewritten);
    if (vacuumEvery > 0 && sinceVacuum >= vacuumEvery) {
      await client.query('VACUUM (ANALYZE) "cards"');
      sinceVacuum = 0;
    }
  }
}
