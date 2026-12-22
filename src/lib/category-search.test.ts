import { describe, expect, it } from 'vitest';
import { matchCategories } from './category-search';

const options = [
  { name: '21st-century Indian sportsmen', count: 1 },
  { name: 'Landmarks in Paris', count: 4 },
  { name: '20th-century Italian sportsmen', count: 3 },
  { name: '20th-century French sportsmen', count: 3 },
];

describe('matchCategories', () => {
  it('finds a word anywhere in the name, whatever the case, largest first', () => {
    expect(matchCategories(options, ' SPORTS ').map((option) => option.name)).toEqual([
      '20th-century French sportsmen',
      '20th-century Italian sportsmen',
      '21st-century Indian sportsmen',
    ]);
  });
  it('lists the largest categories when nothing is typed', () => {
    expect(matchCategories(options, '')[0]?.name).toBe('Landmarks in Paris');
  });
  it('returns nothing for a text no category contains', () => {
    expect(matchCategories(options, 'volcano')).toEqual([]);
  });
});
