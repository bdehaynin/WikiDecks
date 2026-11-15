/**
 * Counts the Wikimedia requests needed to hydrate cards, so import-speed changes can be
 * measured instead of guessed. Read-only: it only issues GET/POST reads to Wikimedia APIs
 * and never touches a database.
 *
 *   npx tsx scripts/benchmark-card-hydration.ts --titles=titles.json [--batch=20]
 *     [--interval-ms=150] [--concurrency=1] [--views=baseline-profiles.json]
 *     [--batch-summary] [--profile-concurrency=4] [--screen=batch|single|both]
 *     [--out=profiles.json]
 *
 * `--screen` also fetches the image file categories used for the sensitivity check, the way
 * the scheduled worker does per batch (`batch`), the way a single card does (`single`), or
 * both, reporting any card where the two disagree.
 *
 * `--views` reads the `pageviews` of a previous run's `--out` file and passes them as
 * index-supplied pageviews, which is what the scheduled worker does with source-index rows.
 * `--concurrency` (1-3) overlaps requests the way the external worker does.
 *
 * `titles.json` is a JSON array of article titles. `--out` writes a compact fingerprint of
 * every resulting card so two runs (before/after a change) can be diffed field by field.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import {
  createWikipediaRequestBudget,
  getCardProfiles,
  getImageFileCategories,
  normalizeTitle,
  withWikipediaRequestBudget,
} from '../src/lib/wikipedia';

const arg = (name: string) =>
  process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3);

const titlesPath = arg('titles');
if (!titlesPath) throw new Error('Pass --titles=<file.json> (a JSON array of titles).');
const titles: string[] = JSON.parse(readFileSync(titlesPath, 'utf8'));
const batchSize = Math.max(1, Math.min(200, Number(arg('batch') ?? 20)));
const intervalMs = Math.max(0, Number(arg('interval-ms') ?? 150));
const concurrency = Math.max(1, Math.min(3, Number(arg('concurrency') ?? 1)));
const viewsPath = arg('views');
const batchSummary = process.argv.includes('--batch-summary');
const profileConcurrency = Math.max(1, Math.min(24, Number(arg('profile-concurrency') ?? 4)));
const screen = arg('screen');
const knownPageviews = viewsPath
  ? new Map<string, number>(
      (
        JSON.parse(readFileSync(viewsPath, 'utf8')) as Array<{
          requested?: string;
          pageviews?: number;
        }>
      )
        .filter((row) => row.requested && typeof row.pageviews === 'number')
        .map((row) => [normalizeTitle(row.requested!), row.pageviews!]),
    )
  : undefined;

type Bucket = { requests: number; ms: number; statuses: Record<string, number> };
const buckets = new Map<string, Bucket>();
function classify(url: string): string {
  if (url.includes('/lw/inference/')) return 'liftwing-quality (unthrottled)';
  if (url.includes('/page/summary/')) return 'rest-summary';
  if (url.includes('/metrics/pageviews/')) return 'rest-pageviews';
  if (url.includes('/w/api.php')) {
    const params = new URL(url).searchParams;
    const prop = params.get('prop') ?? '';
    if (prop === 'categories') return 'file-categories (image screening)';
    if (prop.includes('revisions') && prop.includes('categories')) return 'action-metrics-batch';
    if (prop.includes('categories') || prop.includes('links')) return 'action-metrics-continuation';
    if (prop.includes('pageimages') && !prop.includes('revisions'))
      return 'action-artwork-fallback';
    if (prop.includes('images')) return 'action-file-artwork-fallback';
    return `action-other (${prop || params.get('list') || 'query'})`;
  }
  return 'other';
}

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const key = classify(url);
  const started = Date.now();
  let status = 'network-error';
  try {
    const response = await realFetch(input, init);
    status = String(response.status);
    return response;
  } finally {
    const bucket = buckets.get(key) ?? { requests: 0, ms: 0, statuses: {} };
    bucket.requests += 1;
    bucket.ms += Date.now() - started;
    bucket.statuses[status] = (bucket.statuses[status] ?? 0) + 1;
    buckets.set(key, bucket);
  }
}) as typeof fetch;

async function main() {
  const fingerprints: unknown[] = [];
  let cards = 0;
  let unavailable = 0;
  let screeningMismatches = 0;
  const started = Date.now();
  for (let i = 0; i < titles.length; i += batchSize) {
    const batch = titles.slice(i, i + batchSize);
    const budget = createWikipediaRequestBudget({
      deadline: Date.now() + 10 * 60_000,
      maxRequests: 10_000,
      minIntervalMs: intervalMs,
      concurrency,
    });
    const profiles = await withWikipediaRequestBudget(budget, () =>
      getCardProfiles(batch, {
        batchSummary,
        profileConcurrency,
        qualityRetries: Number(arg('quality-retries') ?? 0),
        // The worker screens images while cards are still being built.
        withImageFileCategories: screen === 'batch' || screen === 'both',
        ...(knownPageviews ? { knownPageviews } : {}),
      }),
    );
    const available = profiles.filter((profile) => profile !== null);
    const sorted = (list: readonly string[]) => [...list].sort();
    const batched =
      screen === 'batch' || screen === 'both'
        ? available.map((profile) => profile.imageFileCategories ?? [])
        : null;
    const single: string[][] | null = screen === 'single' || screen === 'both' ? [] : null;
    if (single) for (const profile of available) single.push(await getImageFileCategories(profile));
    if (batched && single)
      available.forEach((profile, n) => {
        if (JSON.stringify(sorted(batched[n]!)) !== JSON.stringify(sorted(single[n]!))) {
          screeningMismatches += 1;
          process.stderr.write(`screening mismatch: ${profile.wikiTitle}
`);
        }
      });
    const screened = new Map(
      available.map((profile, n) => [profile, (batched ?? single)?.[n] ?? null]),
    );
    profiles.forEach((profile, position) => {
      if (!profile) {
        unavailable += 1;
        fingerprints.push({ requested: batch[position], unavailable: true });
        return;
      }
      cards += 1;
      fingerprints.push({
        requested: batch[position],
        wikiTitle: profile.wikiTitle,
        displayTitle: profile.displayTitle,
        description: profile.description,
        extract: profile.extract,
        imageUrl: profile.imageUrl,
        thumbnailUrl: profile.thumbnailUrl,
        pageUrl: profile.pageUrl,
        wikibaseItem: profile.wikibaseItem,
        pageImageFileName: profile.pageImageFileName,
        pageviews: profile.pageviews,
        qScore: profile.qScore,
        atk: profile.atk,
        def: profile.def,
        rarity: profile.rarity,
        categoryCount: profile.categories.length,
        degraded: profile.degraded,
        ...(screened.get(profile) ? { fileCategories: sorted(screened.get(profile)!) } : {}),
      });
    });
  }
  const seconds = (Date.now() - started) / 1000;
  const rows = [...buckets.entries()].map(([endpoint, b]) => ({
    endpoint,
    requests: b.requests,
    perCard: cards ? +(b.requests / cards).toFixed(3) : 0,
    avgMs: Math.round(b.ms / Math.max(1, b.requests)),
    statuses: b.statuses,
  }));
  const throttled = rows
    .filter((r) => !r.endpoint.includes('unthrottled'))
    .reduce((sum, r) => sum + r.requests, 0);
  const report = {
    titles: titles.length,
    cards,
    unavailable,
    intervalMs,
    concurrency,
    indexSuppliedPageviews: Boolean(knownPageviews),
    batchSummary,
    profileConcurrency,
    batchSize,
    ...(screen ? { screen, screeningMismatches } : {}),
    wallSeconds: +seconds.toFixed(1),
    cardsPerSecond: +(cards / seconds).toFixed(2),
    throttledRequests: throttled,
    throttledRequestsPerCard: cards ? +(throttled / cards).toFixed(3) : 0,
    endpoints: rows.sort((a, b) => b.requests - a.requests),
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  const out = arg('out');
  if (out) writeFileSync(out, JSON.stringify(fingerprints, null, 1));
}

main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.stack : String(error)) + '\n');
  process.exitCode = 1;
});
