/**
 * The importer accepts a daily ceiling up to MAX_DAILY_LIMIT and stores the day's attempt count
 * in `catalogue_enrichment_state.daily_attempted`. If a database CHECK caps that column lower,
 * a run past the cap fails its batch save and backs off for an hour. This guards the relationship.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MAX_DAILY_LIMIT = 1_000_000;
const source = readFileSync(
  path.join(process.cwd(), 'src', 'lib', 'server', 'scheduled-catalogue-enrichment.ts'),
  'utf8',
);

describe('daily_attempted cap', () => {
  it('matches the largest daily limit the importer accepts', () => {
    expect(source).toMatch(/'CATALOGUE_DAILY_LIMIT',\s*\w+,\s*1,\s*1000000\)/);
    const dir = path.join(process.cwd(), 'prisma', 'migrations');
    let cap: number | undefined;
    for (const name of readdirSync(dir).sort()) {
      const file = path.join(dir, name, 'migration.sql');
      let sql: string;
      try {
        sql = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const m of sql.matchAll(/daily_attempted\s+BETWEEN\s+0\s+AND\s+(\d+)/gi))
        cap = Number(m[1]);
    }
    expect(cap).toBeGreaterThanOrEqual(MAX_DAILY_LIMIT);
  });
});
