/**
 * app/api/guilds/[id]/route.test.ts
 * ---------------------------------------------------------------------------
 * Route tests for guild inspection: public hub view and 404 mapping. The
 * engine is mocked - roster/vault/wishlist assembly lives in
 * `lib/server/guilds.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCurrentUserId } from '@/lib/auth/session';
import { getGuildDetail } from '@/lib/server/guilds';
import { GET } from './route';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/guilds', () => ({ getGuildDetail: vi.fn() }));

const mockedUserId = vi.mocked(getCurrentUserId);
const mockedDetail = vi.mocked(getGuildDetail);

const HUB = {
  guild: {
    id: 'g-1',
    name: 'Lore Keepers',
    tag: 'LORE',
    description: null,
    iconUrl: null,
    emblemConfig: null,
    accessType: 'OPEN',
    maxMembers: 20,
    memberCount: 2,
    monthlyPoints: 35,
    coinsVault: 1200,
    leaderId: 'u-1',
    myRole: 'MEMBER',
    isHouse: false,
    roster: [],
    wishlist: [],
  },
};

function get(id: string): Parameters<typeof GET> {
  return [
    new Request(`http://localhost/api/guilds/${id}`),
    { params: Promise.resolve({ id }) },
  ] as unknown as Parameters<typeof GET>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedUserId.mockResolvedValue(null);
});

describe('GET /api/guilds/[id]', () => {
  it('renders the hub for guests and members alike', async () => {
    mockedDetail.mockResolvedValue(HUB);
    const res = await GET(...get('g-1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(HUB);
    expect(mockedDetail).toHaveBeenCalledWith('g-1', null);
  });

  it('resolves the viewer role for signed-in callers', async () => {
    mockedUserId.mockResolvedValue('u-2');
    mockedDetail.mockResolvedValue(HUB);
    await GET(...get('g-1'));
    expect(mockedDetail).toHaveBeenCalledWith('g-1', 'u-2');
  });

  it('404s unknown guilds', async () => {
    mockedDetail.mockResolvedValue({ error: 'not_found' });
    expect((await GET(...get('nope'))).status).toBe(404);
  });
});
