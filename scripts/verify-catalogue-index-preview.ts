/** Read back a published Preview snapshot through the same runtime used by the app. */
import 'dotenv/config';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../src/lib/prisma';
import { RARITY_TIERS } from '../src/lib/scoring';
import {
  getActiveSourceIndex,
  sampleSourceIndexArticle,
} from '../src/lib/server/catalogue-source-index';
import { assertPreviewSourceIndexTarget } from '../src/lib/server/source-index-import-guard';
import { getEnvironmentCardProfile } from '../src/lib/server/environment-card-profiles';
import { SOURCE_INDEX_CARD_INTEGRITY_SQL } from '../src/lib/server/source-index-card-integrity';

async function main() {
  const host = process.argv
    .find((arg) => arg.startsWith('--expected-host='))
    ?.slice('--expected-host='.length);
  const directory = process.argv
    .find((arg) => arg.startsWith('--directory='))
    ?.slice('--directory='.length);
  if (!host || !directory)
    throw new Error('Pass the verified Preview host and local index directory.');
  assertPreviewSourceIndexTarget(process.env, host);
  const index = await getActiveSourceIndex();
  if (!index) throw new Error('No active Preview source index.');
  const samples = [];
  for (const rarity of RARITY_TIERS) {
    const total = index.counts[rarity];
    for (const rank of [0, Math.floor(total / 2), total - 1]) {
      const article = await sampleSourceIndexArticle(rarity, () => rank);
      if (!article) throw new Error('Published source rank was unavailable.');
      samples.push({ rarity, rank, ...article });
    }
  }
  const mismatches = await prisma.$queryRaw<{ count: bigint }[]>`
    SELECT COUNT(*) AS count FROM pack_draw_slots d JOIN cards c ON c.id=d."cardId" WHERE d.rarity<>c.rarity
  `;
  if (Number(mismatches[0]?.count) !== 0)
    throw new Error('Stored pack draw rarities are inconsistent.');
  const integrity = await prisma.$queryRawUnsafe<{ problems: bigint }[]>(
    SOURCE_INDEX_CARD_INTEGRITY_SQL,
  );
  if (Number(integrity[0]?.problems) !== 0)
    throw new Error('Stored rarity caches are inconsistent.');
  const stored = await prisma.$queryRaw<{ total: bigint; calibrated: bigint }[]>`
    SELECT COUNT(*) AS total, COUNT(*) FILTER(WHERE stats_source_index_id=${index.id}) AS calibrated FROM cards
  `;
  const hydration = [];
  if (process.argv.includes('--hydrate-samples')) {
    for (const rarity of RARITY_TIERS) {
      const sample = samples.find((article) => article.rarity === rarity)!;
      const profile = await getEnvironmentCardProfile(sample.wikiTitle);
      if (
        profile.rarity !== rarity ||
        profile.statsSourceIndexId !== index.id ||
        profile.degraded.includes('pageviews')
      ) {
        throw new Error(`Hydration policy mismatch for ${sample.wikiTitle}.`);
      }
      hydration.push({
        title: profile.wikiTitle,
        rarity: profile.rarity,
        pageviews: profile.pageviews,
      });
      process.stdout.write(JSON.stringify({ stage: 'hydration', ...hydration.at(-1) }) + '\n');
    }
  }
  const report = {
    snapshotId: index.id,
    eligibleArticles: index.eligibleArticles,
    counts: index.counts,
    storedCards: Number(stored[0]?.total),
    calibratedStoredCards: Number(stored[0]?.calibrated),
    samples,
    packDrawRarityMismatches: 0,
    hydration,
    checkedAt: new Date().toISOString(),
  };
  await writeFile(
    path.join(directory, 'preview-verification.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}
void main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Preview verification failed');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
