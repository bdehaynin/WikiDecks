// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';

import { useSearchSort } from './use-search-sort';

it('orders a search by best match and gives the list its own order back', () => {
  const { result, rerender } = renderHook(
    ({ search }) => {
      const [sort, setSort] = useState<'rarity' | 'name'>('name');
      return useSearchSort(search, sort, setSort);
    },
    { initialProps: { search: '' } },
  );
  expect(result.current).toMatchObject({ sort: 'name', bestOption: [] });
  rerender({ search: 'rome' });
  expect(result.current.sort).toBe('best');
  expect(result.current.bestOption).toHaveLength(1);
  act(() => result.current.setSort('rarity'));
  expect(result.current.sort).toBe('rarity');
  rerender({ search: '' });
  expect(result.current.sort).toBe('name');
});
