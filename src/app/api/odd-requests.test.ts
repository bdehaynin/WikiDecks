/**
 * app/api/odd-requests.test.ts
 * ---------------------------------------------------------------------------
 * Sends every route what no page of ours sends, as a signed-in player: broken
 * JSON, each field of the body holding the wrong kind of value, and odd texts in
 * the address. A route may refuse, or go on to the database, which is empty here
 * and fails every write in its own words. Any other error is a crash on input
 * nobody checked. A new route is covered as soon as its file exists.
 */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

const database = vi.hoisted(() => ({ calls: [] as string[], sent: [] as unknown[] }));
const REACHED = vi.hoisted(() => 'past the checks');

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({
  unstable_cache: <T>(read: T) => read,
  revalidateTag: () => undefined,
}));
vi.mock('@/lib/auth/session', () => ({
  getCurrentUser: async () => ({ id: 'me', username: 'Me', email: 'me@example.invalid' }),
  getCurrentUserId: async () => 'me',
}));
vi.mock('@/lib/prisma', () => {
  /** What an empty database answers. Writes find nobody and say so by failing. */
  const answer = (name: string): unknown => {
    if (/^find(Unique|First)$/.test(name)) return null;
    if (/^(findMany|groupBy|\$queryRaw|\$queryRawUnsafe)$/.test(name)) return [];
    if (/Many$/.test(name)) return { count: 0 };
    if (/^(count|\$executeRaw|\$executeRawUnsafe)$/.test(name)) return 0;
    throw new Error(`${REACHED}: ${name}`);
  };
  const trap = (name: string): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => trap(String(key)),
      apply: async (_target, _this, args: unknown[]) => {
        database.calls.push(name);
        database.sent.push(...args.filter((arg) => typeof arg !== 'function'));
        if (typeof args[0] === 'function') return args[0](trap('tx'));
        return answer(name);
      },
    });
  return { prisma: trap('prisma') };
});

type Handler = (
  request: NextRequest,
  context: { params: Promise<Record<string, string>> },
) => Promise<Response>;

const files = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
  .map((file) => file.split(path.sep).join('/'))
  .filter((file) => file.endsWith('/route.ts'))
  .sort()
  .map((file) => ({ file, source: readFileSync(path.join(__dirname, file), 'utf8') }));

const BROKEN = ['{"broken"', 'null', '7', '[]', '{}', '[{"id":"x"}]', '{"id":"\\u0000"}'];
/** Kept to the tenth, a measured time in a log can never be this number. */
const FRACTION = 1.2345;
const ODD = [
  null,
  true,
  -1,
  FRACTION,
  1e21,
  '',
  ' ',
  'x'.repeat(5000),
  '__proto__',
  [],
  [null],
  [{ odd: 1 }],
  { odd: 1 },
];

/** Something the database refuses, or that a request must never decide. */
function unfit(value: unknown): boolean {
  if (typeof value === 'number')
    return (
      !Number.isFinite(value) || value === FRACTION || Math.abs(value) > Number.MAX_SAFE_INTEGER
    );
  if (typeof value === 'string') return value.includes('\0');
  if (value instanceof Date) return Number.isNaN(value.getTime());
  if (typeof value !== 'object' || value === null) return false;
  if ('odd' in value || ('skip' in value && Number(value.skip) < 0)) return true;
  return Object.values(value).some(unfit);
}

/** Bodies with every field the source reads, each time all holding one odd value. */
function oddBodies(source: string): string[] {
  const fields = new Set<string>();
  for (const [, name = ''] of source.matchAll(/\b(?:body|input|payload|data)\??\.(\w+)/g))
    fields.add(name);
  for (const [, name = ''] of source.matchAll(/(\w+)\??: unknown/g)) fields.add(name);
  return ODD.map((value) => JSON.stringify(Object.fromEntries([...fields].map((f) => [f, value]))));
}

const ODD_TEXTS = [
  '',
  ' ',
  '-1',
  '0',
  String(FRACTION),
  '1e21',
  'NaN',
  'x'.repeat(5000),
  '__proto__',
];

describe('API routes sent what no page of ours sends', () => {
  const wrong = new Set<string>();
  let logged: MockInstance<typeof console.error>;

  beforeEach(() => {
    wrong.clear();
    vi.stubGlobal('fetch', () => Promise.reject(new Error(`${REACHED}: fetch`)));
    logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const planned = (error: unknown) =>
    String(error).includes(REACHED) || String(error).includes('en.wikipedia.org');

  /** Calls one handler and notes any error that is not the database's own. */
  async function send(name: string, handler: Handler, request: NextRequest, id = 'x') {
    database.calls.length = 0;
    database.sent.length = 0;
    logged.mockClear();
    const report = (what: unknown) => wrong.add(`${name}: ${String(what).slice(0, 400)}`);
    try {
      const { status } = await handler(request, { params: Promise.resolve({ id, code: id }) });
      if (status === 500 && database.calls.length === 0) report(status);
    } catch (error) {
      if (!planned(error)) report(error);
    }
    for (const sent of database.sent.filter(unfit)) report(`sent ${JSON.stringify(sent)}`);
    for (const call of logged.mock.calls) {
      for (const part of call) if (part instanceof Error && !planned(part)) report(part);
    }
  }

  it('refuse a body of the wrong shape, or reach the database without an error', async () => {
    let routes = 0;
    for (const { file, source } of files) {
      if (!source.includes('readBody(')) continue;
      routes += 1;
      const handlers = (await import(path.join(__dirname, file))) as Record<string, Handler>;
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        if (typeof handlers[method] !== 'function') continue;
        for (const body of [...BROKEN, ...oddBodies(source)]) {
          const request = new NextRequest(`http://localhost:3000/${file}`, { method, body });
          await send(`${method} ${file} ${body.slice(0, 80)}`, handlers[method], request);
        }
      }
    }
    expect([...wrong]).toEqual([]);
    expect(routes).toBeGreaterThan(60);
  }, 60_000);

  it('hold up to odd addresses', async () => {
    for (const { file, source } of files) {
      const handlers = (await import(path.join(__dirname, file))) as Record<string, Handler>;
      if (typeof handlers.GET !== 'function' || file.startsWith('auth/[')) continue;
      const names = [...source.matchAll(/\b(?:get|getAll)\('(\w+)'\)/g)].map(
        ([, name = '']) => name,
      );
      const inPath = /\[\w+\]/.test(file);
      if (names.length === 0 && !inPath) continue;
      for (const text of ODD_TEXTS) {
        const query = new URLSearchParams(names.map((name) => [name, text]));
        const request = new NextRequest(`http://localhost:3000/${file}?${query}`);
        await send(
          `GET ${file} ${names} = ${JSON.stringify(text.slice(0, 20))}`,
          handlers.GET,
          request,
          text || 'x',
        );
      }
    }
    expect([...wrong]).toEqual([]);
  }, 60_000);
});
