/**
 * lib/server/skip-empty-reads.ts
 * ---------------------------------------------------------------------------
 * Answers the reads that cannot find anything without asking the database.
 *
 * Prisma loads a relation with a second query on the ids of the first one. When the first one
 * found nothing it still sends that second query, as `WHERE "id" IN (NULL)`, and `in: []` becomes
 * `WHERE 1=0`. Neither can ever match a row. The notification bell alone sent 20 of them each time
 * it was asked, and every one is a trip to the database and server time that is counted.
 *
 * Only whole statements of a few known shapes are recognised: plain columns read from one table,
 * with that impossible condition alone or joined by AND to `column = $n`. Anything else, a count
 * (which answers a row) or an OR above all, goes to the database as before.
 */

import type { PrismaPg } from '@prisma/adapter-pg';

type Adapter = Awaited<ReturnType<PrismaPg['connect']>>;
type Queryable = Pick<Adapter, 'queryRaw'>;

const NAME = String.raw`"[^"]+"(?:\."[^"]+")*`;
const NEVER = String.raw`(?:1=0|${NAME} IN \(NULL\))`;
const EMPTY_READ = new RegExp(
  String.raw`^SELECT [^()]+ FROM ${NAME} WHERE (?:${NEVER}|\((?:${NAME} = \$\d+ AND )+${NEVER}\))` +
    String.raw`(?: ORDER BY [^()]+)?(?: LIMIT \$\d+)?(?: OFFSET \$\d+)?$`,
);

/** True for a read whose condition no row can meet. */
export function findsNothing(sql: string): boolean {
  // The cheap look first: nearly every statement stops here.
  if (!sql.includes(' IN (NULL)') && !sql.includes('1=0')) return false;
  return EMPTY_READ.test(sql);
}

function skipOn<T extends Queryable>(queryable: T): T {
  const ask = queryable.queryRaw.bind(queryable);
  queryable.queryRaw = async (query) =>
    findsNothing(query.sql) ? { columnNames: [], columnTypes: [], rows: [] } : ask(query);
  return queryable;
}

/** Makes every connection and transaction of this adapter skip those reads. */
export function skipEmptyReads(factory: PrismaPg): PrismaPg {
  const connect = factory.connect.bind(factory);
  factory.connect = async () => {
    const adapter = skipOn(await connect());
    const begin = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) => skipOn(await begin(isolationLevel));
    return adapter;
  };
  return factory;
}
