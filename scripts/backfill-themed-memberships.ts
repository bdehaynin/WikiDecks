/**
 * Recompute themed pack memberships for cards that miss the active taxonomy
 * version, in small batches (see src/lib/server/themed-membership-backfill.ts).
 *
 *   npx tsx scripts/backfill-themed-memberships.ts
 *
 * Writes to the database in DATABASE_URL: production needs the owner's yes.
 * Safe while the importer runs and safe to stop and rerun.
 */
import 'dotenv/config';

import { Pool } from 'pg';

import { backfillThemedMemberships } from '../src/lib/server/themed-membership-backfill';

const log = (message: string) => process.stdout.write(`${message}\n`);

async function main() {
  const connectionString = process.env['DATABASE_URL_UNPOOLED'] ?? process.env['DATABASE_URL'];
  if (!connectionString) throw new Error('DATABASE_URL is required.');
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    const state = await client.query<{ activeVersion: string | null }>(
      'SELECT "activeVersion" FROM themed_pack_taxonomy_state WHERE id = 1',
    );
    const version = state.rows[0]?.activeVersion;
    if (!version) {
      log('No active themed pack taxonomy; nothing to do.');
      return;
    }
    const total = await backfillThemedMemberships(client, version, {
      onProgress: (rewritten) => {
        if (rewritten % 50_000 < 2_000) log(`${rewritten.toLocaleString()} cards updated…`);
      },
    });
    log(`Done: ${total.toLocaleString()} cards now carry ${version} memberships.`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
