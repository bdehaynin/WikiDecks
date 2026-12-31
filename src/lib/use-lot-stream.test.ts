// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useLotStream } from './use-lot-stream';

class FakeSource extends EventTarget {
  static CLOSED = 2;
  static all: FakeSource[] = [];
  readyState = 1;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    super();
    FakeSource.all.push(this);
  }
  close() {
    this.readyState = 2;
  }
}
const open = () => FakeSource.all.filter((source) => source.readyState !== 2);

describe('useLotStream', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSource.all = [];
    vi.stubGlobal('EventSource', FakeSource);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('hands over each price and says it is live until the signs stop', () => {
    const onLot = vi.fn();
    const { result, unmount } = renderHook(() => useLotStream(['b', 'a'], true, onLot));
    expect(open()[0]!.url).toBe('/api/auctions/stream?lots=a%2Cb&bids=1');
    expect(result.current()).toBe(false);
    act(() => open()[0]!.onmessage!({ data: '[{"id":"a","currentBid":5}]' }));
    expect(onLot).toHaveBeenCalledWith({ id: 'a', currentBid: 5 });
    expect(result.current()).toBe(true);
    vi.advanceTimersByTime(26_000);
    expect(result.current()).toBe(false);
    unmount();
    expect(open()).toHaveLength(0);
  });

  it('keeps one stream when only the order of the lots changes', () => {
    const { rerender } = renderHook(({ ids }) => useLotStream(ids, false, vi.fn()), {
      initialProps: { ids: ['a', 'b'] },
    });
    rerender({ ids: ['b', 'a'] });
    expect(FakeSource.all).toHaveLength(1);
  });

  it('closes on a forgotten page and opens again when the player is back', () => {
    renderHook(() => useLotStream(['a'], false, vi.fn()));
    vi.advanceTimersByTime(6 * 60_000);
    expect(open()).toHaveLength(0);
    window.dispatchEvent(new Event('pointermove'));
    expect(open()).toHaveLength(1);
  });

  it('tries again later when the server refuses', () => {
    renderHook(() => useLotStream(['a'], false, vi.fn()));
    const [first] = FakeSource.all;
    first!.readyState = 2;
    first!.onerror!();
    window.dispatchEvent(new Event('pointermove'));
    expect(open()).toHaveLength(0);
    vi.advanceTimersByTime(15_000);
    expect(open()).toHaveLength(1);
  });
});
