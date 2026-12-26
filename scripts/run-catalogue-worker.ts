/** Separate scheduled process. Credentials must belong to the restricted catalog role. */
import 'dotenv/config';
import { appendFile } from 'node:fs/promises';
import { z } from 'zod';
import { prisma } from '../src/lib/prisma';
import {
  canResumeSoon,
  mergeTickResults,
  runScheduledCatalogueEnrichment,
  shouldStartNextRun,
  startWhenConnected,
} from '../src/lib/server/scheduled-catalogue-enrichment';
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
  const deadline = started + minutes * 60000;
  let result = await startWhenConnected(() =>
    runScheduledCatalogueEnrichment({
      execution: 'external-worker',
      maxArticles,
      budgetMs: deadline - Date.now(),
    }),
  );
  // A dropped or overloaded database used to end the whole job; wait out the short pause and
  // carry on with the time left, a few times at most.
  for (let resumes = 0; resumes < 5; resumes++) {
    if (!canResumeSoon(result)) break;
    const resumeAt = Math.max(Date.now(), Date.parse(result.retryAt ?? '') || Date.now()) + 1000;
    if (deadline - resumeAt < 5 * 60000) break;
    process.stdout.write(
      `[catalogue-enrichment] ${result.stoppedReason}; resuming at ${new Date(resumeAt).toISOString()}\n`,
    );
    await new Promise((resolve) => setTimeout(resolve, resumeAt - Date.now()));
    const remainingArticles = maxArticles - result.attempted;
    if (remainingArticles < 1) break;
    const next = await startWhenConnected(() =>
      runScheduledCatalogueEnrichment({
        execution: 'external-worker',
        maxArticles: remainingArticles,
        budgetMs: deadline - Date.now(),
      }),
    );
    result = mergeTickResults(result, next);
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
    report.themeImports?.length
      ? `Rotating themes queued: ${report.themeImports
          .map((theme) => `${theme.slug} ${theme.skipped ?? theme.queued}`)
          .join(', ')}.`
      : '',
    report.wikipediaRequests && Object.keys(report.wikipediaRequests).length
      ? `Wikipedia requests by kind: ${Object.entries(report.wikipediaRequests)
          .sort((a, b) => b[1] - a[1])
          .map(([kind, count]) => `${kind} ${count}`)
          .join(', ')}.`
      : '',
    `Cards scored with fallback quality: ${report.qualityFallbacks ?? 0}. Batches retried: ${report.batchRetries ?? 0}.`,
    `Card tables size: ${report.catalogueBytes === null ? 'not measured' : (report.catalogueBytes / 1024 ** 2).toFixed(1) + ' MiB'}.`,
    report.retryAt ? `Resume no earlier than ${report.retryAt}.` : '',
  ].filter(Boolean);
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n\n') + '\n');
  // The workflow reads this to start the next run as soon as this one ends.
  if (process.env.GITHUB_OUTPUT)
    await appendFile(
      process.env.GITHUB_OUTPUT,
      `chain=${shouldStartNextRun(result, elapsedSeconds)}\n`,
    );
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
