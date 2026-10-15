/** Read-only traffic audit. Usage: npx tsx scripts/audit-rarity.ts 2026-10-13 */
import { mkdir, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { rarityForPageviews, SPEC_RARITY_THRESHOLDS } from '../src/lib/cards/rarity';
import { getPageviewSummary } from '../src/lib/wikipedia';

async function main() {
  const end = process.argv[2];
  if (!end || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    throw new Error('Pass the last complete UTC date as YYYY-MM-DD.');
  }
  const endDate = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(endDate.getTime())) throw new Error('Invalid end date.');
  const userAgent = 'WikiDecks/0.1 (https://wiki-decks.com; rarity calibration audit)';
  const samples = [
    'Taylor Swift',
    'Donald Trump',
    'United States',
    'World War II',
    'Albert Einstein',
    'Isaac Newton',
    'Leonardo da Vinci',
    'Black hole',
    'Cat',
    'Dog',
    'Dune (novel)',
    'Pokémon',
    'ChatGPT',
    'Canada',
    'Python (programming language)',
    'Antikythera mechanism',
    'Racket (programming language)',
    'Purple',
    'Battle of Hastings',
    'Ada Lovelace',
  ];

  const months = [];
  for (let offset = 1; offset <= 3; offset += 1) {
    const date = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() - offset, 1));
    const month = date.toISOString().slice(0, 7);
    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${month.replace('-', '/')}/all-days`;
    const response = await fetch(url, {
      headers: { 'User-Agent': userAgent, 'Api-User-Agent': userAgent },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Top-page request failed for ${month}: ${response.status}`);
    const body = z
      .object({
        items: z
          .array(
            z.object({
              articles: z
                .array(
                  z.object({
                    article: z.string(),
                    views: z.number().nonnegative(),
                    rank: z.number().int(),
                  }),
                )
                .nonempty(),
            }),
          )
          .nonempty(),
      })
      .parse(await response.json());
    const allPages = body.items[0]?.articles;
    if (!allPages) throw new Error(`Missing top-page data for ${month}`);
    const pages = allPages.filter(
      (page) =>
        page.article !== 'Main_Page' &&
        !/^(Special|Wikipedia|File|Category|Portal|Help|Template|Talk|User|Draft|Module):/.test(
          page.article,
        ),
    );
    const minimumReturnedViews = Math.min(...allPages.map((page) => page.views));
    const result = {
      month,
      source: url,
      returnedPages: allPages.length,
      minimumReturnedViews,
      // These are main-namespace candidates, not an eligibility-verified catalog.
      cutoffs: [100_000, 150_000, 250_000, 500_000, 750_000, 1_000_000].map((cutoff) => ({
        cutoff,
        candidatesAtOrAbove: pages.filter((page) => page.views >= cutoff).length,
        lowerBoundOnly: minimumReturnedViews >= cutoff,
      })),
      top: pages.slice(0, 10),
    };
    months.push(result);
    process.stdout.write(
      JSON.stringify({ month, cutoffs: result.cutoffs, top: result.top.slice(0, 3) }) + '\n',
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  const articles = [];
  for (const title of samples) {
    try {
      const views = await getPageviewSummary(title, { days: 30, endDate });
      const row = {
        title,
        views: views.totalViews,
        daysReturned: views.daily.length,
        rarity: rarityForPageviews(views.totalViews).rarity,
      };
      articles.push(row);
      process.stdout.write(JSON.stringify(row) + '\n');
    } catch (error) {
      articles.push({ title, error: error instanceof Error ? error.message : 'Request failed' });
    }
  }
  await mkdir('docs', { recursive: true });
  const reportPath = `docs/rarity-audit-${end}.json`;
  await writeFile(
    reportPath,
    JSON.stringify(
      {
        endDate: end,
        startDate: new Date(endDate.getTime() - 29 * 86_400_000).toISOString().slice(0, 10),
        agent: 'user',
        access: 'all-access',
        thresholds: SPEC_RARITY_THRESHOLDS,
        caveats: [
          'Top lists are capped at 1,000 entries and are not a random sample of all articles.',
          'Monthly top lists and the rolling 30-day examples use different date windows.',
          'Main-namespace top-list candidates have not been checked for disambiguation or other eligibility rules.',
        ],
        months,
        articles,
      },
      null,
      2,
    ) + '\n',
  );
  process.stdout.write(`Saved ${reportPath}\n`);
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Rarity audit failed');
  process.exitCode = 1;
});
