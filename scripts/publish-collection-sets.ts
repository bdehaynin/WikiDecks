/** Publish the reviewed full-catalog collection-set snapshot to a verified DB. */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Client } from 'pg';
import { z } from 'zod';
import { assertSourceIndexTarget } from '../src/lib/server/source-index-import-guard';

const arg = (name: string) =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const manifestSchema = z.object({
  schemaVersion: z.literal(1),
  curationVersion: z.number().int().positive().max(999).default(1),
  source: z.object({
    wiki: z.literal('enwiki'),
    wikiDate: z
      .string()
      .regex(/^(?:\d{8}|\d{4}-\d{2}-\d{2})$/)
      .transform((value) => value.replaceAll('-', '')),
    eligibleArticles: z.number().int().positive(),
  }),
  setCount: z.number().int().positive(),
  membershipCount: z.number().int().positive(),
  sets: z.array(
    z.object({
      title: z.string().min(1).max(255),
      family: z.string().min(1).max(80),
      memberCount: z.number().int().min(20).max(100_000),
      description: z.string().default(''),
      targetCount: z.number().int().min(0).max(100_000).default(0),
      difficultyTier: z.enum(['Medium', 'Large', 'Apex']).default('Medium'),
    }),
  ),
});
const rowSchema = z.object({
  pageId: z.number().int().positive(),
  title: z.string().min(1).max(512),
  set: z.string().min(1).max(255),
});
type Membership = z.infer<typeof rowSchema> & { wikiTitle: string };

async function main() {
  const target = z.enum(['preview', 'production']).parse(arg('target'));
  const activate = z.enum(['true', 'false']).default('true').parse(arg('activate')) === 'true';
  const host = arg('expected-host');
  const directory = arg('directory');
  if (!host || !directory) throw new Error('--expected-host and --directory are required');
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(path.join(directory, 'collection-sets.en.json'), 'utf8')),
  );
  if (
    manifest.setCount !== manifest.sets.length ||
    new Set(manifest.sets.map((set) => set.title)).size !== manifest.setCount
  )
    throw new Error('Set manifest count or title uniqueness check failed');
  const definitions = new Map(manifest.sets.map((set) => [set.title, set]));
  const counts = new Map<string, number>();
  const articleSetKeys = new Set<string>();
  const contentHash = createHash('sha256');
  let membershipCount = 0;
  const membersFile = path.join(directory, 'collection-set-members.en.jsonl');
  for await (const line of createInterface({
    input: createReadStream(membersFile),
    crlfDelay: Infinity,
  })) {
    const row = rowSchema.parse(JSON.parse(line));
    if (!definitions.has(row.set)) throw new Error(`Unknown set in membership row: ${row.set}`);
    const key = `${row.set}\0${row.pageId}`;
    if (articleSetKeys.has(key))
      throw new Error(`Duplicate article membership: ${row.pageId} / ${row.set}`);
    articleSetKeys.add(key);
    counts.set(row.set, (counts.get(row.set) ?? 0) + 1);
    contentHash.update(`${JSON.stringify(row)}\n`);
    membershipCount++;
  }
  if (membershipCount !== manifest.membershipCount)
    throw new Error('Membership row count differs from manifest');
  for (const set of manifest.sets)
    if (counts.get(set.title) !== set.memberCount)
      throw new Error(`Member count differs for ${set.title}`);
  const contentSha256 = contentHash.digest('hex');
  const snapshotId = `${manifest.source.wiki}-${manifest.source.wikiDate}${manifest.curationVersion > 1 ? `-v${manifest.curationVersion}` : ''}`;
  const client = new Client({
    connectionString: assertSourceIndexTarget(process.env, host, target),
    connectionTimeoutMillis: 15000,
    query_timeout: 60000,
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      `wikidecks:collection-sets:${snapshotId}`,
    ]);
    const prior = await client.query(
      'SELECT content_sha256 FROM collection_set_snapshots WHERE id=$1 FOR UPDATE',
      [snapshotId],
    );
    if (prior.rowCount && prior.rows[0].content_sha256.trim() !== contentSha256)
      throw new Error(
        'Snapshot ID already exists with different curation content; use a new wiki date/version.',
      );
    await client.query(
      `INSERT INTO collection_set_snapshots(id,wiki_date,eligible_articles,set_count,membership_count,content_sha256)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`,
      [
        snapshotId,
        manifest.source.wikiDate,
        manifest.source.eligibleArticles,
        manifest.setCount,
        membershipCount,
        contentSha256,
      ],
    );
    await client.query(
      `INSERT INTO collection_set_definitions(snapshot_id,title,family,member_count,description,target_count,difficulty_tier)
       SELECT $1,s.title,s.family,s.member_count,s.description,s.target_count,s.difficulty_tier
       FROM jsonb_to_recordset($2::jsonb) AS s(title text,family text,member_count int,description text,target_count int,difficulty_tier text)
       ON CONFLICT(snapshot_id,title) DO NOTHING`,
      [
        snapshotId,
        JSON.stringify(
          manifest.sets.map(
            ({ title, family, memberCount, description, targetCount, difficultyTier }) => ({
              title,
              family,
              member_count: memberCount,
              description,
              target_count: targetCount,
              difficulty_tier: difficultyTier,
            }),
          ),
        ),
      ],
    );
    let batch: Membership[] = [];
    const flush = async () => {
      if (!batch.length) return;
      await client.query(
        `INSERT INTO collection_set_members(snapshot_id,set_title,page_id,wiki_title)
         SELECT $1,m.set,m."pageId",replace(m.title,'_',' ')
         FROM jsonb_to_recordset($2::jsonb) AS m("pageId" int,title text,set text)
         ON CONFLICT(snapshot_id,set_title,page_id) DO NOTHING`,
        [snapshotId, JSON.stringify(batch)],
      );
      batch = [];
    };
    for await (const line of createInterface({
      input: createReadStream(membersFile),
      crlfDelay: Infinity,
    })) {
      const row = rowSchema.parse(JSON.parse(line));
      batch.push({ ...row, wikiTitle: row.title.replaceAll('_', ' ') });
      if (batch.length >= 500) await flush();
    }
    await flush();
    const verification = await client.query(
      `SELECT COUNT(*)::int AS rows FROM collection_set_members WHERE snapshot_id=$1`,
      [snapshotId],
    );
    if (verification.rows[0].rows !== membershipCount)
      throw new Error('Published membership count verification failed');
    if (activate)
      await client.query(
        `INSERT INTO collection_set_state(id,active_snapshot_id,updated_at) VALUES(1,$1,NOW())
       ON CONFLICT(id) DO UPDATE SET active_snapshot_id=EXCLUDED.active_snapshot_id,updated_at=NOW()`,
        [snapshotId],
      );
    await client.query('COMMIT');
    process.stdout.write(
      JSON.stringify({
        event: activate ? 'published' : 'staged',
        target,
        snapshotId,
        eligibleArticles: manifest.source.eligibleArticles,
        setCount: manifest.setCount,
        membershipCount,
        contentSha256,
      }) + '\n',
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}
main().catch((error) => {
  process.stderr.write(
    (error instanceof Error ? error.message : 'Collection set publication failed') + '\n',
  );
  process.exitCode = 1;
});
