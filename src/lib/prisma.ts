/**
 * lib/prisma.ts
 * ---------------------------------------------------------------------------
 * Server-only Prisma client singleton.
 *
 * ## Why a driver adapter?
 *
 * Prisma 7 runs the TypeScript query compiler and talks to PostgreSQL through
 * a driver adapter rather than bundling its own Rust engine. That means the
 * connection string is supplied here, at runtime, exactly as the generated
 * client's own docs describe:
 *
 *   new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
 *
 * ## Why the client is created lazily
 *
 * `createPrismaClient()` throws when `DATABASE_URL` is missing, and that used
 * to happen at *import* time. `lib/server/cards.ts` imports this module
 * unconditionally so it can fall back to live Wikipedia when there is no
 * database - so an eager throw turned "no database configured" into a
 * module-load crash that surfaced as a confusing 500 on whichever route
 * happened to import first, rather than as an error at the point of use.
 *
 * The exported `prisma` is therefore a `Proxy` that constructs the real client
 * on first property access. Importing it is always safe; a missing
 * `DATABASE_URL` is reported by whichever query actually needs it.
 *
 * This module must never be imported from a client component: it pulls in
 * `pg`, which is Node-only.
 */

import { PrismaPg } from '@prisma/adapter-pg';
import { explicitPostgresTls } from '@/lib/postgres-connection';

import { PrismaClient } from '@/generated/prisma/client';
import { skipEmptyReads } from '@/lib/server/skip-empty-reads';
import {
  assertPreviewSourceIndexTarget,
  assertProductionSourceIndexTarget,
} from '@/lib/server/source-index-import-guard';

/** Cached on `globalThis` so hot-reloads reuse one connection pool. */
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Module-scoped instance.
 *
 * This is the variable that actually guarantees a single client. `globalThis`
 * below only extends the lifetime across hot-reloads in development.
 */
let instance: PrismaClient | undefined;

/** How long an interactive transaction may wait to start. See `resolveClient`. */
export const TRANSACTION_MAX_WAIT_MS = 10_000;

/**
 * How long any query may wait for a database connection, a free one from the
 * pool or a new one. Looser than TRANSACTION_MAX_WAIT_MS so busy cron jobs
 * queueing for the pool are not cut short; its job is to stop a hang.
 */
export const CONNECTION_TIMEOUT_MS = 30_000;

/** `maxLifetimeSeconds` for the pg pool, from a whole number of seconds; anything else is unset. */
export function poolMaxLifetime(raw: string | undefined): { maxLifetimeSeconds?: number } {
  const seconds = Number(raw);
  return raw && Number.isInteger(seconds) && seconds > 0 ? { maxLifetimeSeconds: seconds } : {};
}

function resolveClient(): PrismaClient {
  const expectedPreviewHost = process.env.WIKIDECKS_EXPECTED_PREVIEW_DATABASE_HOST;
  if (process.env.VERCEL_ENV === 'preview' && expectedPreviewHost) {
    assertPreviewSourceIndexTarget(process.env, expectedPreviewHost);
  }
  const expectedProductionHost = process.env.WIKIDECKS_EXPECTED_PRODUCTION_DATABASE_HOST;
  if (
    process.env.VERCEL_ENV === 'production' &&
    process.env.WIKIDECKS_SOURCE_INDEX_ENABLED === 'true'
  ) {
    if (!expectedProductionHost) {
      throw new Error('Source index Production database host has not been independently verified.');
    }
    assertProductionSourceIndexTarget(process.env, expectedProductionHost);
  }
  if (instance) return instance;

  // A previous hot-reload stashed the client on globalThis; reuse its pool.
  if (process.env.NODE_ENV !== 'production' && globalForPrisma.prisma) {
    instance = globalForPrisma.prisma;
    return instance;
  }

  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. Copy .env.example to .env and point it at a ' +
        'PostgreSQL instance (see `docker compose up -d db`).',
    );
  }

  const adapter = new PrismaPg({
    connectionString: explicitPostgresTls(connectionString),
    // pg waits forever by default, so a connection that never comes held the
    // request until Vercel killed it at 300 s. Fail fast with an error
    // instead; the route answers 5xx and the player can retry.
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    // A connection cut while a transaction holds it (a database restart) can report its error
    // when nobody listens, and an unheard error can stop the whole server, not one request.
    onConnect: (client) => {
      client.on('error', () => undefined);
    },
    // Long-lived processes (the catalogue worker runs for hours) can set this so pooled
    // connections are replaced before they get old. Unset keeps pg's default: no limit.
    ...poolMaxLifetime(process.env.PG_POOL_MAX_LIFETIME_SECONDS),
  });

  const client = new PrismaClient({
    adapter: skipEmptyReads(adapter),
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    // How long an interactive transaction may wait to start: get a pool
    // connection and send BEGIN. Prisma's 2 s default is shorter than
    // opening a connection to a Neon compute that scaled to zero (it
    // suspends after 5 idle minutes) or, in development, from outside the
    // US. Either failed with P2028 "Unable to start a transaction in the
    // given time" (5 of 6 battle reads after a 12 s pause, from Japan).
    // Each transaction's own `timeout` still bounds the work inside it.
    transactionOptions: { maxWait: TRANSACTION_MAX_WAIT_MS },
  });

  // Cache for the lifetime of this module instance in *all* environments.
  //
  // Only the globalThis hand-off is dev-only: in production the module is
  // evaluated once per process, and inheriting a pool from a warm parent (as
  // happens with some serverless runtimes) would be worse than creating our
  // own. Gating this line on NODE_ENV would mean that under `next start` the
  // cache never populates and *every property access builds a new client and a
  // new connection pool*, which exhausts PostgreSQL's connection limit.
  instance = client;

  if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = client;
  }

  return client;
}

/**
 * Lazily-initialised Prisma client.
 *
 * Only the `get` trap is defined, deliberately. A `getPrototypeOf` trap would
 * force construction whenever anything merely *inspects* the object - and
 * Node's `util.inspect` calls it, so a harmless `console.log(prisma)` would
 * throw on a database-less setup. The cost is that `prisma instanceof
 * PrismaClient` is false; nothing in this codebase needs that.
 *
 * Methods are bound to the resolved client: the Prisma 7 generated client uses
 * private class fields, so forwarding an unbound method would throw
 * "cannot read private member" the moment it was called.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = resolveClient();
    const value = Reflect.get(client as object, property);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

/** Re-export the generated model/enum types for convenience. */
export type {
  Achievement,
  Auction,
  AuctionStatus,
  Bid,
  Card,
  CategoryRewardClaim,
  DirectMessage,
  Friendship,
  Guild,
  GuildMember,
  GuildMessage,
  MarketSale,
  Trade,
  User,
  UserAchievement,
  UserCard,
} from '@/generated/prisma/client';
