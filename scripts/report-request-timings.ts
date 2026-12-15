/**
 * scripts/report-request-timings.ts
 * ---------------------------------------------------------------------------
 * Prints server-side timings recorded by `lib/server/request-timing.ts`:
 * count, median, p90 and max per route, plus the median of each phase.
 *
 *   npm run timings:report            # last 7 days
 *   npm run timings:report -- 30      # last 30 days
 *
 * Reads whichever database DATABASE_URL points at.
 */

import 'dotenv/config';

import { prisma } from '../src/lib/prisma';

function log(line: string): void {
  process.stdout.write(`${line}\n`);
}

async function main(): Promise<void> {
  const days = Number(process.argv[2] ?? 7);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const routes = await prisma.$queryRaw<
    Array<{ name: string; calls: number; ok: number; p50: number; p90: number; max: number }>
  >`
    SELECT name,
      count(*)::int AS calls,
      count(*) FILTER (WHERE status < 400)::int AS ok,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY "totalMs")::int AS p50,
      percentile_cont(0.9) WITHIN GROUP (ORDER BY "totalMs")::int AS p90,
      max("totalMs")::int AS max
    FROM request_timings
    WHERE "createdAt" >= ${since}
    GROUP BY name
    ORDER BY name
  `;
  const phases = await prisma.$queryRaw<Array<{ name: string; phase: string; p50: number }>>`
    SELECT t.name, p.key AS phase,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY p.value::text::numeric)::int AS p50
    FROM request_timings t, jsonb_each(t.phases) p
    WHERE t."createdAt" >= ${since} AND t.status < 400
    GROUP BY t.name, p.key
    ORDER BY t.name, p.key
  `;

  if (routes.length === 0) {
    log(`No timings recorded in the last ${days} days.`);
    return;
  }
  log(`Server-side timings, last ${days} days (ms)\n`);
  for (const route of routes) {
    log(
      `${route.name}: ${route.calls} calls (${route.ok} ok)  median ${route.p50}  p90 ${route.p90}  max ${route.max}`,
    );
    const parts = phases
      .filter((row) => row.name === route.name)
      .map((row) => `${row.phase} ${row.p50}`);
    if (parts.length > 0) log(`  median per phase (ok calls): ${parts.join(', ')}`);
  }
}

main()
  .catch((error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
