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

import {
  ARTWORK_BLUR_KEY,
  SOUND_KEY,
  useArtworkBlur,
  useSoundEnabled,
  useStreamingMode,
} from './settings';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

it('synchronizes sound settings across mounted consumers and other tabs', () => {
  const first = renderHook(() => useSoundEnabled());
  const second = renderHook(() => useSoundEnabled());
  act(() => first.result.current[1](false));
  expect(second.result.current[0]).toBe(false);
  act(() => {
    window.localStorage.setItem(SOUND_KEY, 'on');
    window.dispatchEvent(new StorageEvent('storage', { key: SOUND_KEY, newValue: 'on' }));
  });
  expect(first.result.current[0]).toBe(true);
  expect(second.result.current[0]).toBe(true);
});

it('keeps streaming mode off until the player turns it on, everywhere at once', () => {
  const settings = renderHook(() => useStreamingMode());
  const auctions = renderHook(() => useStreamingMode());
  expect(auctions.result.current[0]).toBe(false);
  act(() => settings.result.current[1](true));
  expect(auctions.result.current[0]).toBe(true);
  act(() => settings.result.current[1](false));
  expect(auctions.result.current[0]).toBe(false);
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
