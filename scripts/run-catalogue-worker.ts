/** Separate scheduled process. Credentials must belong to the restricted catalog role. */
import 'dotenv/config';
import { appendFile } from 'node:fs/promises';
import { z } from 'zod';
import { prisma } from '../src/lib/prisma';
import { runScheduledCatalogueEnrichment } from '../src/lib/server/scheduled-catalogue-enrichment';
const arg = (name: string) =>
  process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3);
async function main() {
  const maxArticles = z.coerce
    .number()
    .int()
    .min(1)
    .max(1000000)
    .parse(arg('max-articles') ?? '1000000');
  const minutes = z.coerce
    .number()
    .min(1)
    .max(350)
    .parse(arg('minutes') ?? '55');
  const started = Date.now();
  const run = () =>
    runScheduledCatalogueEnrichment({
      execution: 'external-worker',
      maxArticles,
      budgetMs: minutes * 60000 - (Date.now() - started),
    });
  let result = await run();
  // The previous run paused the import (an upstream error, at most an hour). When this run was
  // started to carry on, wait out the pause once instead of ending with nothing done.
  if (result.status === 'backoff' && result.attempted === 0 && result.retryAt) {
    const waitMs = Date.parse(result.retryAt) - Date.now() + 5000;
    if (waitMs > 0 && waitMs <= 3600000 && Date.now() + waitMs < started + (minutes - 15) * 60000) {
      process.stdout.write(`Import paused until ${result.retryAt}; waiting.\n`);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      result = await run();
    }
  }
  const elapsedSeconds = Math.round((Date.now() - started) / 1000);
  const stored = result.newRows + result.updatedRows;
  const cardsPerHour = elapsedSeconds > 0 ? Math.round((stored / elapsedSeconds) * 3600) : 0;
  const report = { ...result, elapsedSeconds, cardsPerHour };
  process.stdout.write(JSON.stringify(report) + '\n');
  const seconds = (ms: number) => (ms / 1000).toFixed(0);
  const lines = [
    '## Playable card import',
    `Status: **${report.status}**${report.stoppedReason ? ` (${report.stoppedReason})` : ''}`,
    `New cards: **${report.newRows}**; existing cards refreshed: **${report.updatedRows}**; attempted: **${report.attempted}**; unavailable: **${report.unavailable}**.`,
    `Rate: **${cardsPerHour}** cards per hour over ${elapsedSeconds} seconds.`,
    report.timings
      ? `Time spent: choosing articles ${seconds(report.timings.selectMs)} s, Wikipedia ${seconds(report.timings.wikipediaMs)} s, saving cards ${seconds(report.timings.persistMs)} s, committing ${seconds(report.timings.commitMs)} s (fetching and saving overlap).`
      : '',
    `Pageviews taken from the index: ${report.pageviewsFromIndex ?? 0} of ${report.attempted}. Check against the API: ${report.pageviewSamples ?? 0} sampled, ${report.pageviewMismatches ?? 0} differing.`,
    `Cards scored with fallback quality: ${report.qualityFallbacks ?? 0}. Batches retried: ${report.batchRetries ?? 0}.`,
    `Card tables size: ${report.catalogueBytes === null ? 'not measured' : (report.catalogueBytes / 1024 ** 2).toFixed(1) + ' MiB'}.`,
    report.retryAt ? `Resume no earlier than ${report.retryAt}.` : '',
  ].filter(Boolean);
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n\n') + '\n');
  // The workflow starts the next run straight away while there is more to import: a run that
  // used its whole time, or one that stopped early after storing cards (the next run waits out
  // the pause). A run that stored nothing, hit the daily or storage ceiling, or finished the
  // catalogue does not, so the chain can never spin without making progress.
  if (process.env.GITHUB_OUTPUT) {
    const more = stored > 0 && (result.status === 'budget' || result.status === 'backoff');
    await appendFile(process.env.GITHUB_OUTPUT, `continue=${more ? 'true' : 'false'}\n`);
  }
  if (result.status === 'not-ready' || result.status === 'busy')
    throw new Error(`Worker could not start: ${result.status}.`);
  // A run that stores nothing must not look green: that is how a month-long stall went unseen.
  if (result.status === 'storage-paused')
    throw new Error(
      'Import paused at the storage ceiling (CATALOGUE_MAX_MIB); nothing more stored.',
    );
  if (result.status === 'backoff' && result.attempted > 0 && stored === 0)
    throw new Error('Import failed before storing any card; see the error above.');
  if (result.status === 'backoff')
    process.stdout.write(
      `::warning::Import stopped early (${report.stoppedReason ?? 'error or cooldown'}) after storing ${stored} cards.\n`,
    );
}
main()
  .catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : 'Worker failed') + '\n');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
