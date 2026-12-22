import { describe, expect, it } from 'vitest';
import { poolMaxLifetime } from '@/lib/prisma';
import {
  describeBatchError,
  isConnectionFailure,
  mergeTickResults,
  shouldStartNextRun,
  type EnrichmentTickResult,
} from '@/lib/server/scheduled-catalogue-enrichment';

describe('poolMaxLifetime', () => {
  it('reads a whole number of seconds', () => {
    expect(poolMaxLifetime('1800')).toEqual({ maxLifetimeSeconds: 1800 });
  });

  it('leaves the pool unlimited otherwise', () => {
    for (const raw of [undefined, '', '0', '-5', '1.5', 'soon'])
      expect(poolMaxLifetime(raw)).toEqual({});
  });
});

describe('describeBatchError', () => {
  it('keeps the error code and the end of a long Prisma message', () => {
    const error = Object.assign(
      new Error(
        `Invalid \`prisma.card.upsert()\` invocation\n${'x'.repeat(3000)}\nServer has closed the connection.`,
      ),
      { name: 'PrismaClientKnownRequestError', code: 'P1017' },
    );
    const text = describeBatchError(error);
    expect(text.startsWith('PrismaClientKnownRequestError [P1017]: …')).toBe(true);
    expect(text.endsWith('Server has closed the connection.')).toBe(true);
    expect(text.length).toBeLessThan(1600);
  });

  it('prints a short message whole', () => {
    expect(describeBatchError(new Error('boom'))).toBe('Error: boom');
  });
});

describe('isConnectionFailure', () => {
  it('recognises the pooler refusing a login', () => {
    const error = Object.assign(
      new Error(
        'Invalid `prisma.card.upsert()` invocation: Database error. Code: `08P01`. Message: `server login has been failing, cached error: too many connections for role "wikidecks_catalogue_worker" (server_login_retry)`',
      ),
      { code: 'P2039' },
    );
    expect(isConnectionFailure(error)).toBe(true);
  });

  it('follows the adapter error', () => {
    expect(isConnectionFailure({ meta: { driverAdapterError: { originalCode: '53300' } } })).toBe(
      true,
    );
  });

  it('leaves other failures to the long backoff', () => {
    expect(isConnectionFailure(new Error('null value in column "rarity"'))).toBe(false);
    expect(isConnectionFailure({ code: '23505' })).toBe(false);
  });
});

describe('mergeTickResults', () => {
  const part = (over: Partial<EnrichmentTickResult>): EnrichmentTickResult => ({
    status: 'budget',
    newRows: 0,
    attempted: 0,
    unavailable: 0,
    updatedRows: 0,
    catalogueBytes: null,
    ...over,
  });

  it('adds the counts and keeps the latest status', () => {
    const merged = mergeTickResults(
      part({
        status: 'backoff',
        stoppedReason: 'database-connection',
        newRows: 100,
        attempted: 110,
        wikipediaRequests: { a: 3, 'rate-limited': 1 },
        timings: { selectMs: 1, wikipediaMs: 2, persistMs: 3, commitMs: 4 },
      }),
      part({
        newRows: 50,
        attempted: 60,
        catalogueBytes: 9,
        wikipediaRequests: { a: 2, b: 1 },
        timings: { selectMs: 10, wikipediaMs: 20, persistMs: 30, commitMs: 40 },
      }),
    );
    expect(merged.status).toBe('budget');
    expect(merged.stoppedReason).toBeUndefined();
    expect(merged.newRows).toBe(150);
    expect(merged.attempted).toBe(170);
    expect(merged.catalogueBytes).toBe(9);
    expect(merged.wikipediaRequests).toEqual({ a: 5, b: 1, 'rate-limited': 1 });
    expect(merged.timings).toEqual({ selectMs: 11, wikipediaMs: 22, persistMs: 33, commitMs: 44 });
  });
});

describe('shouldStartNextRun', () => {
  const result = (status: EnrichmentTickResult['status']): EnrichmentTickResult => ({
    status,
    newRows: 0,
    attempted: 0,
    unavailable: 0,
    updatedRows: 0,
    catalogueBytes: null,
  });

  it('chains a run that used its whole time', () => {
    expect(shouldStartNextRun(result('budget'), 350 * 60)).toBe(true);
  });

  it('leaves the next start to the schedule after a short run', () => {
    expect(shouldStartNextRun(result('budget'), 5 * 60)).toBe(false);
  });

  it('never chains after an error, a cooldown or a ceiling', () => {
    for (const status of [
      'backoff',
      'daily-limit',
      'storage-paused',
      'complete',
      'busy',
      'not-ready',
      'disabled',
    ] as const)
      expect(shouldStartNextRun(result(status), 350 * 60)).toBe(false);
  });
});
