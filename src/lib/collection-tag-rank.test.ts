import { describe, expect, it } from 'vitest';
import { rankByTagMatches } from './collection-tag-rank';

describe('rankByTagMatches', () => {
  it('puts copies carrying more of the chosen tags first, keeping ties in order', () => {
    const rows = [
      { id: 'a', tags: ['music'] },
      { id: 'b', tags: ['music', 'test', 'other'] },
      { id: 'c', tags: ['test'] },
      { id: 'd', tags: ['music', 'test'] },
    ];
    expect(rankByTagMatches(rows, ['music', 'test']).map((row) => row.id)).toEqual([
      'b',
      'd',
      'a',
      'c',
    ]);
  });
});
