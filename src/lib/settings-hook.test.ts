// @vitest-environment jsdom
/**
 * lib/settings-hook.test.ts
 * ---------------------------------------------------------------------------
 * Hook tests for the artwork blur switch: the device mirror round-trips
 * through `localStorage`, and toggling updates state immediately (the
 * stuck-switch bug kept `checked` frozen at its mount value).
 */

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ARTWORK_BLUR_KEY, useArtworkBlur } from './settings';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('useArtworkBlur', () => {
  it('defaults to on and persists toggles to the device mirror', () => {
    const { result } = renderHook(() => useArtworkBlur());
    expect(result.current[0]).toBe(true);

    act(() => {
      result.current[1](false);
    });
    expect(result.current[0]).toBe(false);
    expect(window.localStorage.getItem(ARTWORK_BLUR_KEY)).toBe('off');

    act(() => {
      result.current[1](true);
    });
    expect(result.current[0]).toBe(true);
    expect(window.localStorage.getItem(ARTWORK_BLUR_KEY)).toBe('on');
  });

  it('adopts the stored mirror on mount', () => {
    window.localStorage.setItem(ARTWORK_BLUR_KEY, 'off');
    const { result } = renderHook(() => useArtworkBlur());
    expect(result.current[0]).toBe(false);
  });
});
