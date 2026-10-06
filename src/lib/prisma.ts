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
 * ## Why a singleton?
 *
 * `next dev` hot-reloads modules on every save. Without caching the client on
 * `globalThis`, each reload would open a new connection pool and PostgreSQL
 * would eventually refuse connections.
 *
 * This module must never be imported from a client component: it pulls in
 * `pg`, which is Node-only.
 */

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '@/generated/prisma/client';

function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. Copy .env.example to .env and point it at a ' +
        'PostgreSQL instance (see `docker compose up -d db`).',
    );
  }

  const adapter = new PrismaPg({ connectionString });

  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma: PrismaClient = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

/** Re-export the generated model/enum types for convenience. */
export type { Auction, Card, Guild, Trade, User, UserCard } from '@/generated/prisma/client';
