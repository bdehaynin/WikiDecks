import { describe, expect, it, vi } from 'vitest';

vi.mock('next/server', () => ({ after: vi.fn() }));
vi.mock('@/lib/prisma', () => ({
  prisma: { requestTiming: { create: vi.fn(), deleteMany: vi.fn() } },
}));

import { RequestTimer, timedRoute, type TimingRecord } from './request-timing';

function fakeClock(...times: number[]) {
  let i = 0;
  return () => times[Math.min(i++, times.length - 1)]!;
}

describe('RequestTimer', () => {
  it('splits elapsed time into named phases', () => {
    const timer = new RequestTimer(fakeClock(0, 40, 340, 400));
    timer.mark('guard');
    timer.mark('draw');
    expect(timer.phases).toEqual({ guard: 40, draw: 300 });
    expect(timer.header(timer.elapsed())).toBe('guard;dur=40, draw;dur=300, total;dur=400');
  });
});

describe('timedRoute', () => {
  it('records a JSON response and adds a Server-Timing header', async () => {
    const records: TimingRecord[] = [];
    const route = timedRoute(
      'pack.test',
      async (_request, timer) => {
        timer.mark('guard');
        return Response.json({ ok: true }, { status: 201 });
      },
      (record) => records.push(record),
    );
    const response = await route(new Request('http://localhost/api'));
    expect(response.status).toBe(201);
    expect(response.headers.get('Server-Timing')).toMatch(
      /^guard;dur=[\d.]+, finish;dur=[\d.]+, total;dur=[\d.]+$/,
    );
    expect(records).toEqual([
      expect.objectContaining({ name: 'pack.test', status: 201, totalMs: expect.any(Number) }),
    ]);
    expect(Object.keys(records[0]!.phases)).toEqual(['guard', 'finish']);
  });

  it('records error responses too', async () => {
    const records: TimingRecord[] = [];
    const route = timedRoute(
      'pack.test',
      async () => Response.json({ error: 'nope' }, { status: 429 }),
      (record) => records.push(record),
    );
    await route(new Request('http://localhost/api'));
    expect(records[0]).toMatchObject({ status: 429 });
  });

  it('times a streamed response to its last byte', async () => {
    const records: TimingRecord[] = [];
    const route = timedRoute(
      'pack.stream',
      async () =>
        new Response('{"type":"lineup"}\n{"type":"done"}\n', {
          headers: { 'content-type': 'application/x-ndjson' },
        }),
      (record) => records.push(record),
    );
    const response = await route(new Request('http://localhost/api'));
    expect(records).toEqual([]);
    expect(await response.text()).toBe('{"type":"lineup"}\n{"type":"done"}\n');
    expect(response.headers.get('content-type')).toBe('application/x-ndjson');
    expect(records).toHaveLength(1);
    expect(Object.keys(records[0]!.phases)).toEqual(['finish', 'stream']);
  });
});
