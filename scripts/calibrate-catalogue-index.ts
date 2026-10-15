import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { calibrateRarityTiers } from '../src/lib/cards/rarity-calibration';
import { rarityForPageviews, SPEC_RARITY_THRESHOLDS } from '../src/lib/cards/rarity';

async function main() {
  const directory = process.argv[2];
  if (!directory) throw new Error('Pass the local completed index directory.');
  const histogram = z
    .object({
      complete: z.boolean(),
      windowDays: z.number().int(),
      eligibleArticles: z.number().int(),
      sourcesIdentity: z.string(),
      windowStart: z.string(),
      windowEnd: z.string(),
      buckets: z.array(z.object({ views: z.number(), articles: z.number() })),
    })
    .parse(JSON.parse(await readFile(path.join(directory, 'histogram.json'), 'utf8')));
  const legacyCounts = Object.fromEntries(SPEC_RARITY_THRESHOLDS.map(({ rarity }) => [rarity, 0]));
  for (const bucket of histogram.buckets)
    legacyCounts[rarityForPageviews(bucket.views).rarity]! += bucket.articles;
  const policy = {
    ...calibrateRarityTiers(histogram),
    sourcesIdentity: histogram.sourcesIdentity,
    windowStart: histogram.windowStart,
    windowEnd: histogram.windowEnd,
    legacyCounts,
  };
  const destination = path.join(directory, 'policy.json');
  await writeFile(destination + '.tmp', JSON.stringify(policy, null, 2) + '\n');
  await rename(destination + '.tmp', destination);
  process.stdout.write(JSON.stringify(policy, null, 2) + '\n');
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Calibration failed');
  process.exitCode = 1;
});
