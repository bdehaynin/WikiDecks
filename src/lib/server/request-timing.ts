/**
 * lib/server/request-timing.ts
 * ---------------------------------------------------------------------------
 * Durable timings for the routes players wait on (pack openings).
 *
 * Vercel's Hobby plan keeps runtime logs for an hour and has no latency
 * metrics, so `timedRoute` records each call in `request_timings` (name,
 * status, total and per-phase milliseconds) after the response is sent, and
 * adds a `Server-Timing` header that browser dev tools show per request.
 *
 * - A streamed response (`application/x-ndjson`) is timed to its last byte;
 *   one whose client disconnects mid-stream is not recorded.
 * - Recording never delays or fails a response: it runs in `after()` and
 *   swallows its own errors.
 * - A 401 is not recorded: a signed-out flood must not write to the database.
 * - Rows older than `RETENTION_DAYS` are pruned now and then while recording.
 *
 * Read the numbers with `npm run timings:report`.
 */

import { after } from 'next/server';

import type { Prisma } from '@/generated/prisma/client';
import { prisma } from '@/lib/prisma';

const RETENTION_DAYS = 30;
const PRUNE_PROBABILITY = 0.02;

export class RequestTimer {
  private readonly start: number;
  private last: number;
  readonly phases: Record<string, number> = {};

  constructor(private readonly clock: () => number = () => performance.now()) {
    this.start = clock();
    this.last = this.start;
  }

  /** Ends the current phase under `name` (time since the previous mark). */
  mark(name: string): void {
    const now = this.clock();
    this.phases[name] = round((this.phases[name] ?? 0) + now - this.last);
    this.last = now;
  }

  elapsed(): number {
    return round(this.clock() - this.start);
  }

  /** `Server-Timing` value: each phase, then `total`. */
  header(total: number = this.elapsed()): string {
    return [
      ...Object.entries(this.phases).map(([name, ms]) => `${name};dur=${ms}`),
      `total;dur=${total}`,
    ].join(', ');
  }
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}

export interface TimingRecord {
  name: string;
  status: number;
  totalMs: number;
  phases: Record<string, number>;
}

export async function saveTiming(record: TimingRecord): Promise<void> {
  await prisma.requestTiming.create({
    data: {
      name: record.name,
      status: record.status,
      totalMs: Math.round(record.totalMs),
      phases: record.phases as Prisma.InputJsonValue,
    },
  });
  if (Math.random() < PRUNE_PROBABILITY) {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
    await prisma.requestTiming.deleteMany({ where: { createdAt: { lt: cutoff } } });
  }
}

function recordLater(record: TimingRecord): void {
  if (record.status === 401) return;
  const task = saveTiming(record).catch((error: unknown) => {
    console.warn('[timing] could not record', record.name, error);
  });
  try {
    after(task);
  } catch {
    // Outside a request scope (unit tests): the promise simply runs.
  }
}

/**
 * Wraps a route handler so every call is timed and recorded under `name`.
 * The handler gets a `RequestTimer` to `mark` its phases.
 */
export function timedRoute(
  name: string,
  handler: (request: Request, timer: RequestTimer) => Promise<Response>,
  record: (record: TimingRecord) => void = recordLater,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const timer = new RequestTimer();
    const response = await handler(request, timer);
    // Whatever ran after the handler's last mark (usually the commit).
    timer.mark('finish');
    const responded = timer.elapsed();
    const streamed = response.headers.get('content-type')?.includes('ndjson') && response.body;

    if (!streamed) {
      response.headers.set('Server-Timing', timer.header(responded));
      record({ name, status: response.status, totalMs: responded, phases: timer.phases });
      return response;
    }

    // Time a stream to its last byte. Headers are already fixed, so the
    // Server-Timing header covers the work before the first byte.
    const headers = new Headers(response.headers);
    headers.set('Server-Timing', timer.header(responded));
    const body = response.body!.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        flush() {
          timer.mark('stream');
          record({
            name,
            status: response.status,
            totalMs: timer.elapsed(),
            phases: timer.phases,
          });
        },
      }),
    );
    return new Response(body, { status: response.status, headers });
  };
}
