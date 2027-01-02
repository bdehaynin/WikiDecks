// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useKeepAwake } from './use-keep-awake';

const MINUTE = 60_000;
let locks: { released: boolean; release: () => Promise<void> }[];
let request: ReturnType<typeof vi.fn>;
let visibility: DocumentVisibilityState;

beforeEach(() => {
  vi.useFakeTimers();
  locks = [];
  visibility = 'visible';
  request = vi.fn(async () => {
    const lock = {
      released: false,
      release: async () => {
        lock.released = true;
      },
    };
    locks.push(lock);
    return lock;
  });
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'wakeLock');
  Reflect.deleteProperty(document, 'visibilityState');
});

const settle = () => act(async () => vi.advanceTimersByTimeAsync(0));
const on = () => locks.filter((lock) => !lock.released).length;

it('holds the screen on during the moment, and lets go after it', async () => {
  const { rerender, unmount } = renderHook(
    ({ moment }: { moment: string | null }) => useKeepAwake(moment, 20 * MINUTE),
    { initialProps: { moment: null as string | null } },
  );
  await settle();
  expect(request).not.toHaveBeenCalled();
  rerender({ moment: 'lobby' });
  await settle();
  expect(on()).toBe(1);
  rerender({ moment: 'game' });
  await settle();
  expect(on()).toBe(1);
  rerender({ moment: null });
  await settle();
  expect(on()).toBe(0);
  rerender({ moment: 'game' });
  await settle();
  unmount();
  await settle();
  expect(on()).toBe(0);
});

it('asks again when the player comes back to the page', async () => {
  renderHook(() => useKeepAwake('game', 20 * MINUTE));
  await settle();
  locks[0]!.released = true;
  visibility = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  expect(request).toHaveBeenCalledTimes(1);
  visibility = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
  expect(on()).toBe(1);
});

it('asks again at the next tap when the browser refused', async () => {
  request.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
  renderHook(() => useKeepAwake('lobby', 20 * MINUTE));
  await settle();
  expect(on()).toBe(0);
  document.body.click();
  await settle();
  document.body.click();
  await settle();
  expect(on()).toBe(1);
  expect(request).toHaveBeenCalledTimes(2);
});

it('lets the screen go dark on a page left open', async () => {
  renderHook(() => useKeepAwake('lobby', 20 * MINUTE));
  await settle();
  await act(async () => vi.advanceTimersByTimeAsync(20 * MINUTE));
  expect(on()).toBe(0);
  document.body.click();
  await settle();
  expect(on()).toBe(0);
});

it('does nothing in a browser without it', () => {
  Reflect.deleteProperty(navigator, 'wakeLock');
  expect(() => renderHook(() => useKeepAwake('lobby', MINUTE))).not.toThrow();
});
