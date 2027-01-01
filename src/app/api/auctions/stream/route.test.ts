import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: vi.fn() }));
vi.mock('@/lib/server/lot-watch', () => ({ watchLots: vi.fn() }));

import { getCurrentUserId } from '@/lib/auth/session';
import { watchLots, type WatchedLot } from '@/lib/server/lot-watch';
import { GET } from './route';

const stopWatching = vi.fn();
const lot: WatchedLot = {
  id: 'lot-1',
  status: 'ACTIVE',
  currentBid: 100,
  highestBidderId: 'u-rival',
  leaderName: 'Ada',
  expiresAt: new Date(0),
  bidsCount: 2,
  proxyBidderId: 'u-rival',
  proxyCeiling: 900,
};
const get = (query: string) => GET(new Request(`http://localhost/api/auctions/stream?${query}`));

async function firstLot(response: Response) {
  const reader = response.body!.getReader();
  let text = '';
  while (!text.includes('"id"')) text += new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  return JSON.parse(/^data: \[(\{.*\})\]$/m.exec(text)![1]!);
}

describe('GET /api/auctions/stream', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUserId).mockResolvedValue('u-me');
    vi.mocked(watchLots).mockImplementation((_ids, _bids, tell) => {
      tell([lot]);
      return stopWatching;
    });
  });

  it('refuses visitors, no lots and too many lots', async () => {
    expect((await get('lots=')).status).toBe(400);
    const many = Array.from({ length: 121 }, (_, index) => `l${index}`).join(',');
    expect((await get(`lots=${many}`)).status).toBe(400);
    vi.mocked(getCurrentUserId).mockResolvedValue(null);
    expect((await get('lots=lot-1')).status).toBe(401);
  });

  it('never lets an unreadable id into the query all pages share', async () => {
    for (const id of ['a%00b', 'lot-1,a%00b', 'x'.repeat(41), '%20']) {
      expect((await get(`lots=${id}`)).status).toBe(404);
    }
    expect(watchLots).not.toHaveBeenCalled();
  });

  it('never sends a rival’s automatic bid limit, and stops with the page', async () => {
    const sent = await firstLot(await get('lots=lot-1'));
    expect(sent).toMatchObject({ currentBid: 100, isHighestBidder: false, myMaxBid: null });
    expect(JSON.stringify(sent)).not.toContain('900');
    expect(stopWatching).toHaveBeenCalled();
  });

  it('sends the player their own limit', async () => {
    vi.mocked(getCurrentUserId).mockResolvedValue('u-rival');
    expect(await firstLot(await get('lots=lot-1'))).toMatchObject({
      isHighestBidder: true,
      myMaxBid: 900,
    });
  });
});
