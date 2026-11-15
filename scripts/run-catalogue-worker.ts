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
    .max(100000)
    .parse(arg('max-articles') ?? '100000');
  const minutes = z.coerce
    .number()
    .min(1)
    .max(55)
    .parse(arg('minutes') ?? '55');
  const started = Date.now();
  const result = await runScheduledCatalogueEnrichment({
    execution: 'external-worker',
    maxArticles,
    budgetMs: minutes * 60000,
  });
  const report = { ...result, elapsedSeconds: Math.round((Date.now() - started) / 1000) };
  process.stdout.write(JSON.stringify(report) + '\n');
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `## Playable card import\n\nStatus: **${report.status}**\n\nNew cards: **${report.newRows}**; existing cards refreshed: **${report.updatedRows}**; attempted: **${report.attempted}**; unavailable: **${report.unavailable}**.\n\nCard tables size: ${report.catalogueBytes === null ? 'not measured' : (report.catalogueBytes / 1024 ** 2).toFixed(1) + ' MiB'}.\n\nPageview check against the API: ${report.pageviewSamples ?? 0} sampled, ${report.pageviewMismatches ?? 0} differing.\n\nCards scored with fallback quality: ${report.qualityFallbacks ?? 0}.

Elapsed: ${report.elapsedSeconds} seconds.\n${report.retryAt ? '\nResume no earlier than ' + report.retryAt + '.\n' : ''}`,
    );
  if (result.status === 'not-ready' || result.status === 'busy')
    throw new Error(`Worker could not start: ${result.status}.`);
}
main()
  .catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : 'Worker failed') + '\n');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
