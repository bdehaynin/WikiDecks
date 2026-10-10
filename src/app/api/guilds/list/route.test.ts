/**
 * app/api/guilds/list/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for guild discovery: the ranked directory and its search
 * passthrough. The engine is mocked - ranking lives in `lib/guilds.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { listGuilds } from '@/lib/server/guilds';
import { GET } from './route';

vi.mock('@/lib/server/guilds', () => ({ listGuilds: vi.fn() }));

const mockedList = vi.mocked(listGuilds);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/guilds/list', () => {
  it('returns the ranked directory', async () => {
    mockedList.mockResolvedValue({ guilds: [] });
    const res = await GET(new Request('http://localhost/api/guilds/list'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ guilds: [] });
    expect(mockedList).toHaveBeenCalledWith('');
  });

  it('forwards the search query trimmed', async () => {
    mockedList.mockResolvedValue({ guilds: [] });
    await GET(new Request('http://localhost/api/guilds/list?q=%20lore%20'));
    expect(mockedList).toHaveBeenCalledWith('lore');
  });
});
