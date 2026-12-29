/**
 * Read-only end-to-end checks against an explicitly verified database endpoint. Run with
 * `tsx --conditions=react-server`: the search is server-only.
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { browseCatalogue } from '../src/lib/server/catalogue-browse';
import { getActiveSourceIndex } from '../src/lib/server/catalogue-source-index';
import { assertSourceIndexTarget } from '../src/lib/server/source-index-import-guard';
import { RARITY_TIERS, type RarityTier } from '../src/lib/scoring';
import { normalizedTitle, type IndexedCatalogueSort } from '../src/lib/catalogue-browse';
import { prisma } from '../src/lib/prisma';

async function main() {
  const target = process.argv.includes('--production') ? 'production' : 'preview';
  const host = process.argv.find((arg) => arg.startsWith('--expected-host='))?.slice(16);
  if (!host) throw new Error('An independently verified --expected-host is required');
  assertSourceIndexTarget(process.env, host, target);
  const index = await getActiveSourceIndex();
  assert(index);
  const measurements: { check: string; milliseconds: number; count: number }[] = [];
  async function check(sort: IndexedCatalogueSort, q = '', rarities: RarityTier[] = []) {
    const start = Date.now();
    const page = await browseCatalogue({ q, rarities, sort, limit: 60 });
    assert(page);
    assert(page.articles.length <= 60);
    assert(new Set(page.articles.map((row) => row.pageId)).size === page.articles.length);
    const expectedTiers: readonly RarityTier[] = rarities.length ? rarities : RARITY_TIERS;
    if (!q)
      assert.equal(
        page.totalCount,
        expectedTiers.reduce<number>((sum, tier) => sum + index!.counts[tier], 0),
      );
    if (q)
      assert(
        page.articles.every((row) => normalizedTitle(row.wikiTitle).includes(normalizedTitle(q))),
      );
    if (sort.startsWith('atk'))
      assert(
        page.articles.every(
          (row, n) =>
            n === 0 ||
            (sort === 'atk-asc'
              ? row.atk >= page.articles[n - 1]!.atk
              : row.atk <= page.articles[n - 1]!.atk),
        ),
      );
    if (page.nextCursor) {
      const next = await browseCatalogue({ q, rarities, sort, limit: 60, cursor: page.nextCursor });
      assert(next);
      assert(
        !next.articles.some((row) =>
          page.articles.some((previous) => previous.pageId === row.pageId),
        ),
      );
    }
    measurements.push({
      check: `${sort}:${q}:${rarities.join(',')}`,
      milliseconds: Date.now() - start,
      count: page.totalCount,
    });
    return page;
  }
  await check('rarity');
  for (const tier of RARITY_TIERS) await check('rarity', '', [tier]);
  for (const sort of ['name-asc', 'name-desc', 'atk-asc', 'atk-desc'] as const) await check(sort);
  await check('name-asc', 'Dune');
  await check('name-desc', 'Éclair');
  await check('rarity', 'zzzznonexistenttitle123');
  const seen = new Set<number>();
  let cursor: string | null = null;
  for (let n = 0; n < 20; n++) {
    const page = await browseCatalogue({
      q: '',
      rarities: ['LEGENDARY'],
      sort: 'name-asc',
      limit: 60,
      cursor,
    });
    assert(page);
    for (const row of page.articles) {
      assert(!seen.has(row.pageId));
      seen.add(row.pageId);
    }
    cursor = page.nextCursor;
  }
  assert.equal(seen.size, 1200);
  const report = {
    target,
    snapshot: index.id,
    eligibleArticles: index.eligibleArticles,
    boundaryPaging: seen.size,
    measurements,
    verifiedAt: new Date().toISOString(),
  };
  await writeFile(
    `.cache/catalogue-index/${target}-browse-verification.json`,
    JSON.stringify(report, null, 2) + '\n',
  );
  process.stdout.write(JSON.stringify(report) + '\n');
}
main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : 'Catalog verification failed');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
