import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: vi.fn() } }));
vi.mock('@/lib/server/lot-bids', () => ({
  newestBids: vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, [{ id: 'b-1' }]]))),
}));

import { prisma } from '@/lib/prisma';
import { newestBids } from '@/lib/server/lot-bids';
import { lookNow, watchLots, type WatchedLot } from './lot-watch';

const query = vi.mocked(prisma.$queryRaw);
const lot = (currentBid: number) => ({
  id: 'lot-1',
  status: 'ACTIVE',
  currentBid,
  highestBidderId: 'u-1',
  leaderName: 'Ada',
  expiresAt: new Date(5_000_000),
  bidsCount: 1,
  proxyBidderId: null,
  proxyCeiling: null,
});

describe('watchLots', () => {
  const stops: (() => void)[] = [];
  const watch = (withBids: boolean) => {
    const told: WatchedLot[] = [];
    const stop = watchLots(['lot-1'], withBids, (lots) => told.push(...lots));
    stops.push(stop);
    return { told, stop };
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    query.mockResolvedValue([lot(100)] as never);
  });
  afterEach(async () => {
    for (const stop of stops.splice(0)) stop();
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
  });

  it('tells every page where the lot stands, then only what changed', async () => {
    const first = watch(false);
    const second = watch(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(first.told.map((entry) => entry.currentBid)).toEqual([100]);
    query.mockResolvedValue([lot(105)] as never);
    await vi.advanceTimersByTimeAsync(500);
    expect(first.told.map((entry) => entry.currentBid)).toEqual([100, 105]);
    expect(second.told.map((entry) => entry.currentBid)).toEqual([100, 105]);
  });

  it('asks once per turn however many pages look', async () => {
    for (let page = 0; page < 50; page += 1) watch(false);
    await vi.advanceTimersByTimeAsync(500);
    query.mockClear();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(query.mock.calls.length).toBeLessThanOrEqual(7);
  });

  it('looks at once when a bid lands on this server', async () => {
    const { told } = watch(true);
    await vi.advanceTimersByTimeAsync(10);
    query.mockResolvedValue([lot(105)] as never);
    lookNow();
    await vi.advanceTimersByTimeAsync(50);
    expect(told.at(-1)?.currentBid).toBe(105);
  });

  it('reads the bids only for a page that shows them', async () => {
    watch(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(newestBids).toHaveBeenLastCalledWith([], 10);
    const open = watch(true);
    await vi.advanceTimersByTimeAsync(300);
    expect(open.told.at(-1)?.bids).toEqual([{ id: 'b-1' }]);
  });

  it('goes on after a failed read, and stops with the last page', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    query.mockRejectedValueOnce(new Error('down'));
    const { told, stop } = watch(false);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(told).toHaveLength(1);
    stop();
    await vi.advanceTimersByTimeAsync(300);
    query.mockClear();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(query).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
});
