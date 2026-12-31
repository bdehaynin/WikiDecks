// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useVisiblePolling } from './use-visible-polling';
let hidden = false;
let online = true;
beforeEach(() => {
  hidden = false;
  online = true;
  vi.useFakeTimers();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() =>
    hidden ? 'hidden' : 'visible',
  );
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
it('pauses hidden/offline pages and refreshes when they resume', async () => {
  const task = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useVisiblePolling(task, 1000));
  await act(async () => {});
  expect(task).toHaveBeenCalledTimes(1);
  act(() => {
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000);
  });
  expect(task).toHaveBeenCalledTimes(1);
  await act(async () => {
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(task).toHaveBeenCalledTimes(2);
  act(() => {
    online = false;
    window.dispatchEvent(new Event('offline'));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000);
  });
  expect(task).toHaveBeenCalledTimes(2);
  await act(async () => {
    online = true;
    window.dispatchEvent(new Event('online'));
  });
  expect(task).toHaveBeenCalledTimes(3);
});
it('never overlaps a slow poll and stops after unmount', async () => {
  let finish!: () => void;
  const task = vi.fn().mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const hook = renderHook(() => useVisiblePolling(task, 1000));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
    window.dispatchEvent(new Event('online'));
  });
  expect(task).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish();
  });
  hook.unmount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(task).toHaveBeenCalledTimes(1);
});
it('does not poll a disabled or initially hidden view', async () => {
  const task = vi.fn().mockResolvedValue(undefined);
  hidden = true;
  renderHook(() => useVisiblePolling(task, 1000));
  renderHook(() => useVisiblePolling(task, 1000, false));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(task).not.toHaveBeenCalled();
});
it('slows down on a page left open and catches up on the next touch', async () => {
  const task = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useVisiblePolling(task, 5000));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4 * 60_000);
  });
  const before = task.mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(task.mock.calls.length - before).toBe(2);
  await act(async () => {
    window.dispatchEvent(new Event('pointerdown'));
  });
  expect(task.mock.calls.length - before).toBe(3);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(task.mock.calls.length - before).toBe(5);
});
it('keeps the time of the last read when only the interval changes', async () => {
  const task = vi.fn().mockResolvedValue(undefined);
  const other = vi.fn().mockResolvedValue(undefined);
  const hook = renderHook(({ run, every }) => useVisiblePolling(run, every), {
    initialProps: { run: task, every: 45_000 },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  hook.rerender({ run: task, every: 15_000 });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4_000);
  });
  expect(task).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
  expect(task).toHaveBeenCalledTimes(2);
  // Something else to read is read at once.
  hook.rerender({ run: other, every: 15_000 });
  await act(async () => {});
  expect(other).toHaveBeenCalledTimes(1);
});
it('stops on a page nobody has touched for a long while, until the mouse moves', async () => {
  window.dispatchEvent(new Event('keydown'));
  const task = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useVisiblePolling(task, 45_000));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(25 * 60_000);
  });
  const before = task.mock.calls.length;
  expect(before).toBeGreaterThan(8);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(8 * 3_600_000);
  });
  expect(task).toHaveBeenCalledTimes(before);
  await act(async () => {
    window.dispatchEvent(new Event('pointermove'));
  });
  expect(task).toHaveBeenCalledTimes(before + 1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(90_000);
  });
  expect(task).toHaveBeenCalledTimes(before + 3);
});
it('does not ask again after a glance at another tab, and keeps the rhythm', async () => {
  const task = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useVisiblePolling(task, 45_000));
  const look = async (awayMs: number) => {
    act(() => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(awayMs);
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
  };
  await act(async () => {});
  await look(4_000);
  expect(task).toHaveBeenCalledTimes(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(41_000);
  });
  expect(task).toHaveBeenCalledTimes(2);
  await look(12_000);
  expect(task).toHaveBeenCalledTimes(3);
});
it('asks again on return when the last read failed', async () => {
  const task = vi.fn().mockRejectedValue(new Error('offline'));
  renderHook(() => useVisiblePolling(task, 45_000));
  await act(async () => {});
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3_000);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(task).toHaveBeenCalledTimes(2);
});
it('asks a third as often after three minutes without a sign, until the mouse moves', async () => {
  const task = vi.fn().mockResolvedValue(undefined);
  renderHook(() => useVisiblePolling(task, 45_000));
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const move = () => act(async () => void window.dispatchEvent(new Event('pointermove')));
  await wait(6 * 60_000);
  const before = task.mock.calls.length;
  await wait(9 * 60_000);
  expect(task.mock.calls.length - before).toBe(4);
  // Nothing newer than 45 s: read at once, then at the normal pace.
  await wait(60_000);
  await move();
  expect(task.mock.calls.length - before).toBe(5);
  await wait(90_000);
  expect(task.mock.calls.length - before).toBe(7);
});
