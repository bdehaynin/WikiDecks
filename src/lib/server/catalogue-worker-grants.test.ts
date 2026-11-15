/**
 * The hosted catalogue worker writes cards as the restricted `wikidecks_catalogue_worker`
 * role. A trigger on `cards` runs as that role, so every table the trigger reads needs a
 * SELECT grant in the migrations; without one each import batch fails with
 * "permission denied for table ...". This guards that relationship statically.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const migrationsDir = path.join(process.cwd(), 'prisma', 'migrations');
const migrations = readdirSync(migrationsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()
  .map((name) => ({
    name,
    sql: readFileSync(path.join(migrationsDir, name, 'migration.sql'), 'utf8'),
  }));

/** Tables the worker role can SELECT from, according to GRANT statements in the migrations. */
function workerReadableTables(): Set<string> {
  const readable = new Set<string>();
  for (const { sql } of migrations) {
    for (const match of sql.matchAll(
      /GRANT\s+([A-Z,\s]+?)\s+ON\s+([^;]+?)\s+TO\s+wikidecks_catalogue_worker/gi,
    )) {
      if (!/\bSELECT\b/i.test(match[1]!)) continue;
      for (const table of match[2]!.split(',')) readable.add(table.trim().replace(/"/g, ''));
    }
  }
  return readable;
}

/** Tables read (`FROM`/`JOIN`) inside a trigger function's body, from its defining migration. */
function tablesReadBy(functionName: string): string[] {
  const owner = [...migrations]
    .reverse()
    .find(({ sql }) => new RegExp(`FUNCTION\\s+"?${functionName}"?\\s*\\(`, 'i').test(sql));
  if (!owner) throw new Error(`No migration defines ${functionName}.`);
  const start = owner.sql.search(new RegExp(`FUNCTION\\s+"?${functionName}"?\\s*\\(`, 'i'));
  const end = owner.sql.indexOf('$$ LANGUAGE', start);
  const body = owner.sql.slice(start, end === -1 ? undefined : end);
  return [
    ...new Set(
      [...body.matchAll(/\b(?:FROM|JOIN)\s+"?([a-z_]+)"?/gi)]
        .map((match) => match[1]!)
        // `unnest`, `LATERAL` and similar are not tables; real tables are snake_case names
        // that some migration creates.
        .filter((name) => migrations.some(({ sql }) => sql.includes(`CREATE TABLE "${name}"`))),
    ),
  ];
}

describe('catalogue worker database grants', () => {
  it('can read every table the cards themed-pack trigger reads', () => {
    const read = tablesReadBy('assign_card_themed_pack_memberships');
    expect(read).toEqual(
      expect.arrayContaining(['themed_pack_taxonomy_state', 'themed_pack_category_lookup']),
    );
    const readable = workerReadableTables();
    expect(read.filter((table) => !readable.has(table))).toEqual([]);
  });

  it('keeps the worker read-only on that taxonomy data', () => {
    for (const { sql } of migrations) {
      expect(sql).not.toMatch(
        /GRANT\s+[^;]*\b(?:INSERT|UPDATE|DELETE|ALL)\b[^;]*\s+ON\s+[^;]*themed_pack[^;]*\s+TO\s+wikidecks_catalogue_worker/i,
      );
    }
  });
});
