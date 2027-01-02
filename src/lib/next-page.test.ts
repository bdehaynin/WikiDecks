import { expect, it } from 'vitest';

import { withNextPage } from './next-page';

it('adds a page without the rows already shown', () => {
  const row = (id: string, n = 0) => ({ id, n });
  const shown = [row('a'), row('b')];
  expect(withNextPage(shown, [row('b', 1), row('c'), row('c', 2)], (r) => r.id)).toEqual([
    row('a'),
    row('b'),
    row('c'),
  ]);
});
