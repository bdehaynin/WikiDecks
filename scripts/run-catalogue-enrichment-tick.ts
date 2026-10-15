/** Operator smoke test using exactly the hosted worker and its persistent quotas. */
import 'dotenv/config';
import { z } from 'zod';
import { prisma } from '../src/lib/prisma';
import { assertSourceIndexTarget } from '../src/lib/server/source-index-import-guard';
import { runScheduledCatalogueEnrichment } from '../src/lib/server/scheduled-catalogue-enrichment';
const arg = (name: string) =>
  process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3);
async function main() {
  const target = z.enum(['preview', 'production']).parse(arg('target') ?? 'preview');
  const host = arg('expected-host');
  if (!host) throw new Error('--expected-host must be independently verified');
  assertSourceIndexTarget(process.env, host, target);
  if (target === 'production' && process.env.VERCEL_ENV !== 'production')
    throw new Error('Production ticks require VERCEL_ENV=production');
  process.env[
    target === 'production'
      ? 'WIKIDECKS_EXPECTED_PRODUCTION_DATABASE_HOST'
      : 'WIKIDECKS_EXPECTED_PREVIEW_DATABASE_HOST'
  ] = host;
  const maxArticles = z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .parse(arg('max-articles') ?? '20');
  const seconds = z.coerce
    .number()
    .int()
    .min(30)
    .max(210)
    .parse(arg('seconds') ?? '90');
  const result = await runScheduledCatalogueEnrichment({ maxArticles, budgetMs: seconds * 1000 });
  process.stdout.write(JSON.stringify(result) + '\n');
}
main()
  .catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : 'Tick failed') + '\n');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
