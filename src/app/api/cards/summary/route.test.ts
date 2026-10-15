/**
 * app/api/cards/summary/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for the per-card lead-text read: id validation, the stored
 * extract verbatim, and 404s for unknown ids. No sensitivity recomputation
 * happens here by design (pinned by the shape: only `id` and `extract`).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { prisma } from '@/lib/prisma';
import { GET } from './route';

vi.mock('@/lib/prisma', () => ({
  prisma: { card: { findUnique: vi.fn() } },
}));

const mockedFind = vi.mocked(prisma.card.findUnique);

function get(id: string | null): Request {
  const url =
    id === null
      ? 'http://localhost/api/cards/summary'
      : `http://localhost/api/cards/summary?id=${encodeURIComponent(id)}`;
  return new Request(url);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/cards/summary', () => {
  it('requires an id', async () => {
    expect((await GET(get(null))).status).toBe(400);
    expect((await GET(get('   '))).status).toBe(400);
    expect(mockedFind).not.toHaveBeenCalled();
  });

  it('returns the stored lead verbatim and nothing else', async () => {
    mockedFind.mockResolvedValue({ id: 'card-1', extract: 'Lead paragraph.' } as never);
    const res = await GET(get('card-1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 'card-1', extract: 'Lead paragraph.' });
    expect(mockedFind).toHaveBeenCalledWith({
      where: { id: 'card-1' },
      select: { id: true, extract: true },
    });
  });

  it('404s unknown cards', async () => {
    mockedFind.mockResolvedValue(null);
    expect((await GET(get('card-ghost'))).status).toBe(404);
  });
});
