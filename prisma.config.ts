/**
 * Prisma CLI configuration (Prisma 7+).
 *
 * Prisma 7 moved the datasource connection string out of `schema.prisma` and
 * into this file, and replaced the default generator with the ESM-first
 * `prisma-client` generator. See:
 * https://www.prisma.io/docs/orm/reference/prisma-config-reference
 *
 * `dotenv/config` is imported explicitly because the Prisma CLI no longer
 * loads `.env` files implicitly.
 */
import 'dotenv/config';

import { defineConfig, env } from 'prisma/config';
import { explicitPostgresTls } from './src/lib/postgres-connection';

export default defineConfig({
  schema: 'prisma/schema.prisma',

  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },

  datasource: {
    // `env()` fails fast with a clear message if DATABASE_URL is missing,
    // which is much better than an opaque connection error later on.
    url: explicitPostgresTls(process.env.DATABASE_URL_UNPOOLED || env('DATABASE_URL')),
  },
});
