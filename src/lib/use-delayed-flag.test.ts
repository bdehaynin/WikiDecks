// @vitest-environment jsdom
/**
 * lib/use-delayed-flag.test.ts
 * ---------------------------------------------------------------------------
 * Flips true only after `active` holds for the full delay, and resets the
 * instant `active` drops - a fast operation never sees it turn true.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useDelayedFlag } from './use-delayed-flag';

afterEach(() => {
  vi.useRealTimers();
});

describe('useDelayedFlag', () => {
  function renderFlag() {
    return renderHook(({ active }: { active: boolean }) => useDelayedFlag(active, 1000), {
      initialProps: { active: false },
    });
  }

  it('stays false while inactive', () => {
    const { result } = renderFlag();
    expect(result.current).toBe(false);
  });

  it('flips true only once active has held for the full delay', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderFlag();

    rerender({ active: true });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);
  });

  it('resets the instant active goes false, even mid-delay', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderFlag();

    rerender({ active: true });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    rerender({ active: false });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toBe(false);
  });

  it('starts a fresh window on a new activation', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderFlag();

    rerender({ active: true });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toBe(true);

    rerender({ active: false });
    rerender({ active: true });
    expect(result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current).toBe(true);
  });
});
