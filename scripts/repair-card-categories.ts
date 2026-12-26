/**
 * Gives cards back the subjects that imports before 2026-12-23 cut off, so they join the themed
 * packs and contests they belong to (see src/lib/server/category-repair.ts).
 *
 *   npx tsx scripts/repair-card-categories.ts --dry-run [--limit 1000]
 *   npx tsx scripts/repair-card-categories.ts --rarity LEGENDARY,ULTRA_RARE,SUPER_RARE
 *   npx tsx scripts/repair-card-categories.ts [--after <card id>]
 *
 * One or two Wikipedia requests per 50 damaged cards. Writes to the database in DATABASE_URL:
 * production needs the owner's yes. Safe while the importer runs, and safe to stop and rerun.
 */
import 'dotenv/config';

import { Pool } from 'pg';

import { repairCategories } from '../src/lib/server/category-repair';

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
  let lastReport = 0;
  try {
    const result = await repairCategories(client, {
      dryRun,
      limit,
      afterId: argument('--after'),
      rarities: argument('--rarity')?.split(','),
      onBatch: ({ scanned, repaired, lastId }) => {
        if (Date.now() - lastReport < 10_000) return;
        lastReport = Date.now();
        log(
          `${scanned.toLocaleString()} read, ${repaired.toLocaleString()} repaired (last id ${lastId})`,
        );
      },
    });
    log(
      `${dryRun ? 'Dry run' : 'Done'}: ${result.scanned.toLocaleString()} cards read, ` +
        `${result.damaged.toLocaleString()} looked damaged, ${result.repaired.toLocaleString()} ` +
        `${dryRun ? 'would be' : 'were'} repaired. Last id: ${result.lastId ?? 'none'}.`,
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
