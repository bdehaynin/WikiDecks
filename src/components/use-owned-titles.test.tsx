// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/api-client', () => ({ getOwnedTitles: vi.fn() }));

import { getOwnedTitles } from '@/lib/api-client';
import { useOwnedTitles } from './use-owned-titles';

const mocked = vi.mocked(getOwnedTitles);

beforeEach(() => {
  mocked.mockReset();
});

it('looks up only titles it has not checked and keeps earlier answers', async () => {
  mocked.mockResolvedValueOnce({ owned: ['Moon'] }).mockResolvedValueOnce({ owned: ['Venus'] });
  const first = ['Moon', 'Mars'];
  const { result, rerender } = renderHook(({ titles }) => useOwnedTitles(titles, true), {
    initialProps: { titles: first },
  });
  await waitFor(() => expect(result.current.has('Moon')).toBe(true));
  rerender({ titles: [...first, 'Venus'] });
  await waitFor(() => expect(result.current.has('Venus')).toBe(true));
  expect(mocked).toHaveBeenNthCalledWith(1, ['Moon', 'Mars']);
  expect(mocked).toHaveBeenNthCalledWith(2, ['Venus']);
  expect(result.current.has('Moon')).toBe(true);
});

it('asks nothing for a signed-out visitor', () => {
  const { result } = renderHook(() => useOwnedTitles(['Moon'], false));
  expect(result.current.size).toBe(0);
  expect(mocked).not.toHaveBeenCalled();
});

it('splits a long list into lookups of at most 100 titles', async () => {
  mocked.mockResolvedValue({ owned: [] });
  const titles = Array.from({ length: 150 }, (_, i) => `T${i}`);
  renderHook(() => useOwnedTitles(titles, true));
  await waitFor(() => expect(mocked).toHaveBeenCalledTimes(2));
  expect(mocked.mock.calls[0]?.[0]).toHaveLength(100);
  expect(mocked.mock.calls[1]?.[0]).toHaveLength(50);
});
