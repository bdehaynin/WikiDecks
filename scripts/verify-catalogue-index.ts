/** Cross-check the offline all-access/user aggregate against the per-article API. */
import { spawnSync } from 'node:child_process';
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { getPageviewSummary } from '../src/lib/wikipedia';

async function main() {
  const directory = process.argv[2];
  if (!directory) throw new Error('Pass the completed local index directory.');
  const histogram = JSON.parse(await readFile(path.join(directory, 'histogram.json'), 'utf8'));
  if (!histogram.complete || histogram.windowDays !== 30)
    throw new Error('Complete 30-day index required.');
  const titles = [
    'Earth',
    'United States',
    'Albert Einstein',
    'Dune (novel)',
    'Tsunami',
    'Chess',
    'Cat',
    'Stonehenge',
    'London',
    'English language',
    'Laser',
    'Vaccination',
  ];
  const result = spawnSync('python', ['scripts/lookup-catalogue-index.py', directory], {
    input: JSON.stringify(titles),
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
  });
  if (result.status !== 0) throw new Error('Local verification lookup failed.');
  const indexed = z
    .record(z.string(), z.object({ views: z.number().int().nonnegative() }))
    .parse(JSON.parse(result.stdout));
  const checks = [];
  for (const title of titles) {
    if (!indexed[title]) throw new Error(`Verification article absent: ${title}`);
    const api = await getPageviewSummary(title, {
      days: 30,
      endDate: new Date(histogram.windowEnd + 'T00:00:00Z'),
    });
    const difference = Math.abs(api.totalViews - indexed[title].views);
    const passed = difference <= Math.max(20, api.totalViews * 0.005);
    const check = {
      title,
      indexedViews: indexed[title].views,
      apiViews: api.totalViews,
      difference,
      passed,
    };
    checks.push(check);
    process.stdout.write(JSON.stringify(check) + '\n');
  }
  const report = {
    sourcesIdentity: histogram.sourcesIdentity,
    windowStart: histogram.windowStart,
    windowEnd: histogram.windowEnd,
    passed: checks.every((check) => check.passed),
    checks,
  };
  const destination = path.join(directory, 'verification.json');
  await writeFile(destination + '.tmp', JSON.stringify(report, null, 2) + '\n');
  await rename(destination + '.tmp', destination);
  if (!report.passed) throw new Error('Bulk/API traffic mismatch; do not activate this index.');
}
void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Verification failed');
  process.exitCode = 1;
});
