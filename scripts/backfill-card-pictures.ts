/**
 * Gives cards that show a letter or a locator map their Wikidata item's picture, when the
 * item has one (see src/lib/server/card-picture-backfill.ts). Cards without one keep their
 * artwork.
 *
 *   npx tsx scripts/backfill-card-pictures.ts --dry-run [--limit 1000]
 *   npx tsx scripts/backfill-card-pictures.ts [--after <card id>]
 *
 * Per 50 cards: one Wikidata request, plus one Commons request to screen the pictures found.
 * Writes to the database in DATABASE_URL: production needs the owner's yes. Safe while the
 * importer runs, and safe to stop and rerun (pass the last printed id to --after).
 */
import 'dotenv/config';

import { Pool } from 'pg';

import { backfillCardPictures } from '../src/lib/server/card-picture-backfill';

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
    const result = await backfillCardPictures(client, {
      dryRun,
      limit,
      afterId: argument('--after'),
      onBatch: ({ checked, pictured, lastId }) => {
        if (checked % 1_000 < 50)
          log(
            `${checked.toLocaleString()} checked, ${pictured.toLocaleString()} pictures (last id ${lastId})`,
          );
      },
    });
    log(
      `${dryRun ? 'Dry run' : 'Done'}: ${result.checked.toLocaleString()} cards checked, ` +
        `${result.pictured.toLocaleString()} ${dryRun ? 'would get' : 'now have'} a picture. Last id: ${result.lastId ?? 'none'}.`,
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
