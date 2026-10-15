/** Read-only, unseeded main-namespace sample. No cards are created or updated. */
import { mkdir, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { rarityForPageviews, SPEC_RARITY_ORDER } from '../src/lib/cards/rarity';
import {
  fetchMediaWikiJson,
  getPageviewSummary,
  isPlausibleTitle,
  MIN_ELIGIBLE_SIZE_BYTES,
} from '../src/lib/wikipedia';

async function main() {
  const end = process.argv[2];
  if (!end || !/^\d{4}-\d{2}-\d{2}$/.test(end)) throw new Error('Pass YYYY-MM-DD.');
  const endDate = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(endDate.getTime())) throw new Error('Invalid end date.');
  const raw = await fetchMediaWikiJson(
    {
      generator: 'random',
      grnnamespace: '0',
      grnfilterredir: 'nonredirects',
      grnlimit: '200',
      prop: 'info|pageprops',
      ppprop: 'disambiguation',
    },
    z.object({
      query: z.object({
        pages: z.array(
          z.object({
            pageid: z.number().int(),
            ns: z.number().int(),
            title: z.string(),
            length: z.number().int(),
            pageprops: z.record(z.string(), z.unknown()).optional(),
          }),
        ),
      }),
    }),
    { cache: false },
  );
  const pages = raw.query.pages.filter(
    (page) =>
      page.ns === 0 &&
      page.length >= MIN_ELIGIBLE_SIZE_BYTES &&
      !Object.hasOwn(page.pageprops ?? {}, 'disambiguation') &&
      isPlausibleTitle(page.title),
  );
  const articles: {
    pageid: number;
    title: string;
    views: number;
    daysReturned: number;
    rarity: ReturnType<typeof rarityForPageviews>['rarity'];
  }[] = [];
  const errors = [];
  for (const page of pages) {
    try {
      const views = await getPageviewSummary(page.title, { days: 30, endDate });
      articles.push({
        pageid: page.pageid,
        title: page.title,
        views: views.totalViews,
        daysReturned: views.daily.length,
        rarity: rarityForPageviews(views.totalViews).rarity,
      });
    } catch (error) {
      errors.push({
        title: page.title,
        error: error instanceof Error ? error.message : 'Request failed',
      });
    }
    if ((articles.length + errors.length) % 25 === 0)
      process.stdout.write(
        `Measured ${articles.length}; failed ${errors.length}; total candidates ${pages.length}\n`,
      );
  }
  const counts = Object.fromEntries(
    SPEC_RARITY_ORDER.map((rarity) => [
      rarity,
      articles.filter((article) => article.rarity === rarity).length,
    ]),
  );
  const report = {
    startDate: new Date(endDate.getTime() - 29 * 86_400_000).toISOString().slice(0, 10),
    endDate: end,
    method:
      'MediaWiki generator=random, namespace 0, no redirects; exclude disambiguations and pages below 500 bytes',
    sampled: raw.query.pages.length,
    eligible: pages.length,
    measured: articles.length,
    caveat:
      'Small random sample can assess common tiers; it cannot estimate rarest-tier population counts accurately.',
    counts,
    errors,
    articles,
  };
  await mkdir('docs', { recursive: true });
  await writeFile(`docs/rarity-random-sample-${end}.json`, JSON.stringify(report, null, 2) + '\n');
  process.stdout.write(
    JSON.stringify({ measured: articles.length, failed: errors.length, counts }) + '\n',
  );
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Random rarity audit failed');
  process.exitCode = 1;
});
