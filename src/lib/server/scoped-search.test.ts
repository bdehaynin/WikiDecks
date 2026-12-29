import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: vi.fn(), card: { findMany: vi.fn() } },
}));
vi.mock('./catalogue-ranked-search', async (original) => ({
  ...(await original<object>()),
  meaningsOf: vi.fn(async () => []),
}));
vi.mock('./search-redirect', () => ({ redirectOf: vi.fn(async () => null) }));

import { prisma } from '@/lib/prisma';
import { meaningsOf } from './catalogue-ranked-search';
import { inFoundOrder, searchWithin } from './scoped-search';

const titles = vi.mocked(prisma.$queryRaw);
const namesakes = vi.mocked(prisma.card.findMany);
const row = (title: string, pageviews: number) => ({ key: title, title, pageviews });
const owned = { ownedBy: 'u1' };

beforeEach(() => {
  titles.mockReset().mockResolvedValue([]);
  namesakes.mockReset().mockResolvedValue([]);
});

describe('searchWithin', () => {
  it('filters nothing without a search', async () => {
    await expect(searchWithin('  ', owned)).resolves.toBeNull();
    expect(titles).not.toHaveBeenCalled();
  });

  it('puts the best answer first and leaves out look-alikes', async () => {
    titles.mockResolvedValueOnce([
      row('Google Chrome', 900_000),
      row('Romelu Lukaku', 90_000),
      row('Ancient Rome', 80_000),
      row('Rome', 108_000),
    ]);
    await expect(searchWithin('rome', owned)).resolves.toEqual(['Rome', 'Ancient Rome']);
  });

  it('knows a finished word although the list does not hold the thing itself', async () => {
    namesakes.mockResolvedValue([{ wikiTitle: 'Rome', pageviews: 108_000 }] as never);
    titles
      .mockResolvedValueOnce([row('Google Chrome', 900_000), row('Romelu Lukaku', 90_000)])
      .mockResolvedValueOnce([row('Julius Caesar', 200_000)]);
    await expect(searchWithin('rome', owned)).resolves.toEqual(['Julius Caesar']);
    titles.mockResolvedValueOnce([row('Romelu Lukaku', 90_000)]).mockResolvedValueOnce([]);
    await expect(searchWithin('rome', owned)).resolves.toEqual([]);
  });

  it('completes a word still being typed', async () => {
    titles.mockResolvedValueOnce([row('Napoleon', 300_000)]);
    await expect(searchWithin('napol', owned)).resolves.toEqual(['Napoleon']);
  });

  it('gives letters inside a word when nothing else has them', async () => {
    titles.mockResolvedValueOnce([row('Google Chrome', 900_000)]).mockResolvedValueOnce([]);
    await expect(searchWithin('hrom', owned)).resolves.toEqual(['Google Chrome']);
  });

  it('finds what a nickname or a misspelling means', async () => {
    vi.mocked(meaningsOf).mockResolvedValueOnce([{ text: 'Albert Einstein', guessed: true }]);
    titles.mockResolvedValueOnce([]).mockResolvedValueOnce([row('Albert Einstein', 300_000)]);
    await expect(searchWithin('einstien', owned)).resolves.toEqual(['Albert Einstein']);
  });
});

it('orders rows as found, copies of one card as they came', () => {
  const rows = [
    { c: 'b', n: 1 },
    { c: 'a', n: 2 },
    { c: 'b', n: 3 },
  ];
  expect(inFoundOrder(rows, ['a', 'b'], (one) => one.c).map((one) => one.n)).toEqual([2, 1, 3]);
});
