/**
 * Chooses again the picture of cards whose article has no lead image: until 2027-01-02 they
 * got the article's alphabetically first file (see src/lib/server/card-picture-repick.ts).
 *
 *   npx tsx scripts/repick-card-pictures.ts --dry-run [--rarities LEGENDARY,ULTRA_RARE] [--limit 100]
 *   npx tsx scripts/repick-card-pictures.ts [--rarities LEGENDARY,ULTRA_RARE] [--after <card id>]
 *
 * A dry run prints every change it would make and writes nothing. Writes to the database in
 * DATABASE_URL: production needs the owner's yes. Safe while the importer runs, and safe to
 * stop and rerun (pass the last printed id to --after).
 */
import 'dotenv/config';

import { Pool } from 'pg';

import { RARITY_TIERS, type RarityTier } from '../src/lib/scoring';
import { repickCardPictures } from '../src/lib/server/card-picture-repick';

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
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0))
    throw new Error('--limit must be a positive whole number.');
  const rarities = (argument('--rarities') ?? 'LEGENDARY,ULTRA_RARE,SUPER_RARE').split(',');
  const isTier = (value: string): value is RarityTier =>
    (RARITY_TIERS as readonly string[]).includes(value);
  if (!rarities.every(isTier))
    throw new Error(`--rarities takes names from: ${RARITY_TIERS.join(', ')}.`);
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    const result = await repickCardPictures(client, {
      rarities,
      dryRun,
      limit,
      afterId: argument('--after'),
      onChange: ({ wikiTitle, from, to }) => log(`${wikiTitle}: ${from} -> ${to}`),
      onBatch: ({ checked, changed, lastId }) => {
        if (checked % 1_000 < 20)
          log(
            `${checked.toLocaleString()} checked, ${changed.toLocaleString()} changed (last id ${lastId})`,
          );
      },
    });
    log(
      `${dryRun ? 'Dry run' : 'Done'}: ${result.checked.toLocaleString()} cards checked, ` +
        `${result.changed.toLocaleString()} ${dryRun ? 'would get' : 'now have'} another picture, ` +
        `${result.unread.toLocaleString()} articles could not be read. Last id: ${result.lastId ?? 'none'}.`,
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
