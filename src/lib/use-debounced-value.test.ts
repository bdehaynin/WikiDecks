// @vitest-environment jsdom
/**
 * lib/use-debounced-value.test.ts
 * ---------------------------------------------------------------------------
 * The debounce trails input by the quiet window, trims, and resets its
 * timer on every keystroke.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useDebouncedValue } from './use-debounced-value';

afterEach(() => {
  vi.useRealTimers();
});

describe('useDebouncedValue', () => {
  function renderDebounced() {
    return renderHook(({ value }: { value: string }) => useDebouncedValue(value, 300), {
      initialProps: { value: '' },
    });
  }

  it('trails input by the delay, trimmed', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderDebounced();

    expect(result.current).toBe('');
    rerender({ value: '  ada ' });
    expect(result.current).toBe('');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current).toBe('ada');
  });

  it('restarts the window on every keystroke', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderDebounced();

    rerender({ value: 'a' });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    rerender({ value: 'ad' });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toBe('');
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe('ad');
  });
});
