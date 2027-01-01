import { describe, expect, it } from 'vitest';

import { withRelated } from './with-related';

describe('withRelated', () => {
  it('leaves out a row whose related account is gone, and keeps the order', () => {
    const rows = [
      { id: 'a', user: { username: 'Ann' } },
      { id: 'b', user: null as unknown as { username: string } },
      { id: 'c', user: { username: 'Cy' } },
    ];
    expect(withRelated(rows, 'user').map((row) => row.id)).toEqual(['a', 'c']);
  });

  it('checks every relation it is given', () => {
    const rows = [
      { challenger: {}, opponent: {} },
      { challenger: {}, opponent: null },
      { challenger: null, opponent: {} },
    ];
    expect(withRelated(rows, 'challenger', 'opponent')).toHaveLength(1);
  });

  it('keeps a row that did not ask for the relation', () => {
    const rows: Array<{ id: string; user?: object }> = [{ id: 'a' }];
    expect(withRelated(rows, 'user')).toHaveLength(1);
  });
});
