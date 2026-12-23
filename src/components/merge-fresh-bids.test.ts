import { expect, it, vi } from 'vitest';

import type { MyBid, MyBidsResult } from '@/lib/api-client';

vi.mock('next-auth/react', () => ({ useSession: vi.fn() }));

import { mergeFreshBids } from './marketplace-view';

const bids = (...ids: string[]) => ids.map((auctionId) => ({ auctionId }) as MyBid);
function result(active: MyBid[], history: MyBid[], cursors: [string | null, string | null]) {
  return {
    active,
    history,
    activeCount: 0,
    historyCount: 0,
    wonCount: 0,
    activeCursor: cursors[0],
    historyCursor: cursors[1],
  } satisfies MyBidsResult;
}

it('keeps the older pages on screen behind the first page read again', () => {
  const current = result(bids('a', 'b'), bids('h1', 'h2', 'h3', 'h4'), [null, 'after-h4']);
  // `b` has ended since, so it moved to the history.
  const fresh = result(bids('a'), bids('b', 'h1'), [null, 'after-h1']);
  const merged = mergeFreshBids(current, fresh);
  expect(merged.active.map((bid) => bid.auctionId)).toEqual(['a']);
  expect(merged.history.map((bid) => bid.auctionId)).toEqual(['b', 'h1', 'h2', 'h3', 'h4']);
  expect(merged.historyCursor).toBe('after-h4');
});
