// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { playBattleSound } from '@/lib/audio';

import { useStartCall } from './use-start-call';

vi.mock('@/lib/audio', () => ({ playBattleSound: vi.fn(async () => true) }));

const MINUTE = 60_000;
let hidden: boolean;
const load = vi.fn(async () => undefined);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  hidden = false;
  document.title = 'Battle | WikiDecks';
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'hidden');
});

function show(next: boolean) {
  hidden = !next;
  document.dispatchEvent(new Event('visibilitychange'));
}
const start = () =>
  renderHook(
    ({ waiting, started }: { waiting: boolean; started: boolean }) =>
      useStartCall(waiting, started, load, 20 * MINUTE),
    { initialProps: { waiting: true, started: false } },
  );
const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));

it('asks for news only while the waiting page is out of sight, and not for ever', () => {
  const { rerender } = start();
  pass(10_000);
  expect(load).not.toHaveBeenCalled();
  show(false);
  pass(9_000);
  expect(load).toHaveBeenCalledTimes(3);
  pass(20 * MINUTE);
  const asked = load.mock.calls.length;
  pass(5 * MINUTE);
  expect(load).toHaveBeenCalledTimes(asked);
  rerender({ waiting: false, started: false });
  show(true);
  show(false);
  pass(9_000);
  expect(load).toHaveBeenCalledTimes(asked);
});

it('calls the player back with a sound and the title, until they look', () => {
  const { rerender } = start();
  show(false);
  rerender({ waiting: false, started: true });
  expect(playBattleSound).toHaveBeenCalledOnce();
  expect(document.title).toBe('Your game has started!');
  show(true);
  expect(document.title).toBe('Battle | WikiDecks');
});

it('says nothing to who is looking, nor to who opens a game already started', () => {
  const watching = start();
  watching.rerender({ waiting: false, started: true });
  watching.unmount();
  hidden = true;
  renderHook(() => useStartCall(false, true, load, MINUTE));
  expect(playBattleSound).not.toHaveBeenCalled();
  expect(document.title).toBe('Battle | WikiDecks');
});

it('says what the page asked it to, at the pace it asked', () => {
  const { rerender } = renderHook(
    ({ waiting }: { waiting: boolean }) =>
      useStartCall(waiting, !waiting, load, MINUTE, { call: 'Your turn!', askMs: 10_000 }),
    { initialProps: { waiting: true } },
  );
  show(false);
  pass(30_000);
  expect(load.mock.calls.length).toBeLessThanOrEqual(3);
  rerender({ waiting: false });
  expect(document.title).toBe('Your turn!');
});
