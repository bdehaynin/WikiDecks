/**
 * lib/server/catalogue-growth.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for bulk catalogue growth: dedupes against the stored
 * catalogue before any metrics fetch, stops at the target or the time
 * budget, and survives a dead upstream.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { fetchRandomTitles, getCardProfiles } from '@/lib/wikipedia';
import { persistProfile } from './wiki-card-resolver';
import { growCatalogue } from './catalogue-growth';

vi.mock('@/lib/prisma', () => ({
  prisma: { card: { findMany: vi.fn() }, $queryRawUnsafe: vi.fn() },
}));
vi.mock('@/lib/wikipedia', () => ({ fetchRandomTitles: vi.fn(), getCardProfiles: vi.fn() }));
vi.mock('./wiki-card-resolver', () => ({ persistProfile: vi.fn() }));

const mockedTitles = vi.mocked(fetchRandomTitles);
const mockedProfiles = vi.mocked(getCardProfiles);
const mockedFindMany = vi.mocked(prisma.card.findMany);
const mockedPersist = vi.mocked(persistProfile);

function profile(wikiTitle: string) {
  return { wikiTitle } as unknown as Awaited<ReturnType<typeof getCardProfiles>>[number];
}

beforeEach(() => {
  vi.resetAllMocks();
  mockedFindMany.mockResolvedValue([] as never);
  vi.mocked(prisma.$queryRawUnsafe).mockResolvedValue([{ bytes: 0 }]);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('growCatalogue', () => {
  it('stops and makes no Wikimedia call once a configured ceiling is reached', async () => {
    vi.stubEnv('CATALOGUE_MAX_MIB', '700');
    vi.mocked(prisma.$queryRawUnsafe).mockResolvedValue([{ bytes: 700 * 1024 ** 2 }]);
    const result = await growCatalogue(50, 10000);
    expect(result.created).toBe(0);
    expect(mockedTitles).not.toHaveBeenCalled();
  });
  it('keeps growing at any table size when no ceiling is configured', async () => {
    vi.mocked(prisma.$queryRawUnsafe).mockResolvedValue([{ bytes: 500 * 1024 ** 3 }]);
    mockedTitles.mockResolvedValueOnce(['Brand New']);
    mockedProfiles.mockResolvedValueOnce([profile('Brand New')]);
    mockedPersist.mockResolvedValueOnce(undefined as never);
    const result = await growCatalogue(1, 10000);
    expect(result.created).toBe(1);
  });
  it('skips titles already in the catalogue before fetching their metrics', async () => {
    mockedTitles.mockResolvedValueOnce(['Already Stored', 'Brand New']);
    mockedFindMany.mockResolvedValueOnce([{ wikiTitle: 'Already Stored' }] as never);
    mockedProfiles.mockResolvedValueOnce([profile('Brand New')]);
    mockedPersist.mockResolvedValueOnce(undefined as never);

    const result = await growCatalogue(1, 10_000);

    expect(mockedProfiles).toHaveBeenCalledWith(['Brand New']);
    expect(result.attempted).toBe(1);
    expect(result.created).toBe(1);
  });

  it('stops once the target is reached, not mid-batch over it', async () => {
    mockedTitles.mockResolvedValueOnce(['A', 'B', 'C']);
    mockedProfiles.mockResolvedValueOnce([profile('A'), profile('B'), profile('C')]);
    mockedPersist.mockResolvedValue(undefined as never);

    const result = await growCatalogue(2, 10_000);

    expect(result.created).toBe(2);
    expect(mockedPersist).toHaveBeenCalledTimes(2);
  });

  it('stops at the time budget even if the target is unmet', async () => {
    mockedTitles.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      return ['Perpetual'];
    });
    mockedProfiles.mockResolvedValue([profile('Perpetual')]);
    mockedPersist.mockResolvedValue(undefined as never);
    // Every title is "already stored" so nothing ever mints, but the loop
    // must still exit on time rather than spin forever.
    mockedFindMany.mockResolvedValue([{ wikiTitle: 'Perpetual' }] as never);

    const result = await growCatalogue(1000, 40);

    expect(result.created).toBe(0);
    expect(result.durationMs).toBeGreaterThanOrEqual(40);
  });

  it('stops rather than spin when the random-title fetch fails', async () => {
    mockedTitles.mockRejectedValue(new Error('upstream down'));

    const result = await growCatalogue(50, 10_000);

    expect(result).toEqual({ attempted: 0, created: 0, durationMs: expect.any(Number) });
    expect(mockedFindMany).not.toHaveBeenCalled();
  });

  it('retries one transient random-title failure before stopping', async () => {
    vi.useFakeTimers();
    mockedTitles
      .mockRejectedValueOnce(Object.assign(new Error('upstream timeout'), { code: 'TIMEOUT' }))
      .mockResolvedValueOnce(['Recovered Article']);
    mockedProfiles.mockResolvedValueOnce([profile('Recovered Article')]);
    mockedPersist.mockResolvedValueOnce(undefined as never);

    const pending = growCatalogue(1, 60_000);
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(mockedTitles).toHaveBeenCalledTimes(2);
    expect(result.created).toBe(1);
  });

  it('keeps going past one persist failure', async () => {
    mockedTitles.mockResolvedValueOnce(['Bad One', 'Good One']);
    mockedProfiles.mockResolvedValueOnce([profile('Bad One'), profile('Good One')]);
    mockedPersist
      .mockRejectedValueOnce(new Error('constraint violation'))
      .mockResolvedValueOnce(undefined as never);

    const result = await growCatalogue(1, 10_000);

    expect(result.created).toBe(1);
  });
});
