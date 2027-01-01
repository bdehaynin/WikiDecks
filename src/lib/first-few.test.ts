// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { useFirstFew } from './first-few';

const sixty = Array.from({ length: 60 }, (_, index) => index);

it('draws a list that arrives a screenful first, then whole', async () => {
  const { result, rerender } = renderHook(({ list }) => useFirstFew(list), {
    initialProps: { list: [] as number[] },
  });
  act(() => rerender({ list: sixty }));
  expect(result.current.length).toBeLessThan(60);
  expect(result.current).toEqual(sixty.slice(0, result.current.length));
  await waitFor(() => expect(result.current).toEqual(sixty));

  // A filter's answer, later, is drawn whole: the page is already there.
  rerender({ list: [...sixty].reverse() });
  expect(result.current).toHaveLength(60);
});

it('draws a list that was there from the start whole, so the page can scroll back to its place', () => {
  const { result } = renderHook(() => useFirstFew(sixty));
  expect(result.current).toEqual(sixty);
});
