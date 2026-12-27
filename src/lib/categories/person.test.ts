import { describe, expect, it } from 'vitest';
import { isPersonByCategories } from './person';

const filled = (...names: string[]) => [
  ...names,
  ...Array.from({ length: 20 - names.length }, (_, i) => `Subject ${i}`),
];

describe('isPersonByCategories', () => {
  it('trusts a year of birth or death', () => {
    expect(isPersonByCategories(['1961 births'])).toBe(true);
    expect(isPersonByCategories(['100 BC births'])).toBe(true);
    expect(isPersonByCategories(['Living people'])).toBe(true);
  });

  it('reads the subjects of a list that was cut off', () => {
    const subjects = ['Alumni of Harvard', '20th-century American lawyers'];
    expect(isPersonByCategories(filled(...subjects))).toBe(true);
    // A list that was not cut would still have the year of birth.
    expect(isPersonByCategories(subjects)).toBe(false);
    expect(isPersonByCategories(filled('20th-century American lawyers'))).toBe(false);
  });

  it('leaves out films, bands and characters with the same subjects', () => {
    const subjects = ['American male actors', 'People from Boston'];
    for (const other of ['2009 films', 'American rock bands', 'Marvel Comics male characters'])
      expect(isPersonByCategories(filled(...subjects, other))).toBe(false);
  });
});
