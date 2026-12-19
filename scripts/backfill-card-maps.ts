/**
 * Gives cards that have no picture, but whose article has coordinates, a locator map as
 * artwork (see src/lib/card-map.ts and src/lib/server/card-map-backfill.ts).
 *
 *   npx tsx scripts/backfill-card-maps.ts --dry-run [--limit 1000]
 *   npx tsx scripts/backfill-card-maps.ts [--after <card id>]
 *
 * One paced Wikipedia request per 50 pictureless cards. Writes to the database in
 * DATABASE_URL: production needs the owner's yes. Safe while the importer runs, and safe to
 * stop and rerun (pass the last printed id to --after to skip what is done).
 */
import 'dotenv/config';

import { Pool } from 'pg';

import { backfillCardMaps } from '../src/lib/server/card-map-backfill';

const log = (message: string) => process.stdout.write(`${message}\n`);

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function main() {
  const connectionString = process.env['DATABASE_URL_UNPOOLED'] ?? process.env['DATABASE_URL'];
  if (!connectionString) throw new Error('DATABASE_URL is required.');
  const dryRun = process.argv.includes('--dry-run');
  const limitArgument = argument('--limit');
  const limit = limitArgument ? Number(limitArgument) : undefined;
  if (limit !== undefined && !(limit > 0)) throw new Error('--limit must be a positive number.');
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    const result = await backfillCardMaps(client, {
      dryRun,
      limit,
      afterId: argument('--after'),
      onBatch: ({ checked, mapped, lastId }) => {
        if (checked % 1_000 < 50)
          log(
            `${checked.toLocaleString()} checked, ${mapped.toLocaleString()} maps (last id ${lastId})`,
          );
      },
    });
    log(
      `${dryRun ? 'Dry run' : 'Done'}: ${result.checked.toLocaleString()} pictureless cards checked, ` +
        `${result.mapped.toLocaleString()} ${dryRun ? 'would get' : 'now have'} a map. Last id: ${result.lastId ?? 'none'}.`,
    );
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
