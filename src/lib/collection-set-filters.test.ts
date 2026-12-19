import { describe, expect, it } from 'vitest';

import {
  countActiveSetFilters,
  DEFAULT_SET_FILTERS,
  filterAndSortSets,
  parseSetFilters,
  setProgressOf,
  setThemes,
  writeSetFilters,
  type FilterableSet,
} from './collection-set-filters';

function set(overrides: Partial<FilterableSet> & { category: string }): FilterableSet {
  return {
    description: '',
    theme: 'Science',
    difficultyTier: 'Medium',
    owned: 0,
    total: 30,
    percent: 0,
    complete: false,
    claimed: false,
    reward: 100,
    ...overrides,
  };
}

const SETS = [
  set({ category: 'Volcanoes', theme: 'Nature', difficultyTier: 'Large', total: 120, reward: 400 }),
  set({ category: 'Atoms', owned: 10, percent: 33, reward: 150 }),
  set({
    category: 'Cheeses',
    theme: 'Food',
    owned: 30,
    percent: 100,
    complete: true,
    reward: 200,
  }),
  set({
    category: 'Empires',
    theme: 'History',
    difficultyTier: 'Apex',
    total: 900,
    owned: 900,
    percent: 100,
    complete: true,
    claimed: true,
    reward: 1000,
  }),
];

describe('setProgressOf', () => {
  it('names the four stages of a set', () => {
    expect(SETS.map(setProgressOf)).toEqual(['not-started', 'in-progress', 'ready', 'complete']);
  });
});

describe('filterAndSortSets', () => {
  it('filters by text, theme, size and progress together', () => {
    const names = (state: Partial<typeof DEFAULT_SET_FILTERS>) =>
      filterAndSortSets(SETS, { ...DEFAULT_SET_FILTERS, ...state }).map((entry) => entry.category);
    expect(names({ theme: 'Science' })).toEqual(['Atoms']);
    expect(names({ size: 'Apex' })).toEqual(['Empires']);
    expect(names({ progress: 'ready' })).toEqual(['Cheeses']);
    expect(names({ search: 'VOLC' })).toEqual(['Volcanoes']);
    expect(names({ theme: 'Food', size: 'Large' })).toEqual([]);
  });

  it('keeps the server order for Recommended and sorts the rest', () => {
    const sorted = (sort: (typeof DEFAULT_SET_FILTERS)['sort']) =>
      filterAndSortSets(SETS, { ...DEFAULT_SET_FILTERS, sort }).map((entry) => entry.category);
    expect(sorted('recommended')).toEqual(['Volcanoes', 'Atoms', 'Cheeses', 'Empires']);
    expect(sorted('name')).toEqual(['Atoms', 'Cheeses', 'Empires', 'Volcanoes']);
    expect(sorted('progress')).toEqual(['Empires', 'Cheeses', 'Atoms', 'Volcanoes']);
    expect(sorted('smallest')).toEqual(['Atoms', 'Cheeses', 'Volcanoes', 'Empires']);
    expect(sorted('largest')).toEqual(['Empires', 'Volcanoes', 'Atoms', 'Cheeses']);
    expect(sorted('reward')).toEqual(['Empires', 'Volcanoes', 'Cheeses', 'Atoms']);
  });

  it('ignores progress filters and sorts for a visitor', () => {
    const result = filterAndSortSets(
      SETS,
      { ...DEFAULT_SET_FILTERS, progress: 'ready', sort: 'progress' },
      { signedIn: false },
    );
    expect(result.map((entry) => entry.category)).toEqual([
      'Volcanoes',
      'Atoms',
      'Cheeses',
      'Empires',
    ]);
  });

  it('does not change the list it was given', () => {
    const copy = [...SETS];
    filterAndSortSets(SETS, { ...DEFAULT_SET_FILTERS, sort: 'name' });
    expect(SETS).toEqual(copy);
  });
});

describe('address round trip', () => {
  it('reads known values and drops unknown ones', () => {
    expect(
      parseSetFilters(
        new URLSearchParams('q=gods&theme=Culture&size=Apex&progress=ready&sort=reward'),
      ),
    ).toEqual({
      search: 'gods',
      theme: 'Culture',
      size: 'Apex',
      progress: 'ready',
      sort: 'reward',
    });
    expect(parseSetFilters(new URLSearchParams('size=Huge&progress=x&sort=random'))).toEqual(
      DEFAULT_SET_FILTERS,
    );
  });

  it('writes only what differs from the defaults and keeps other keys', () => {
    const params = writeSetFilters(new URLSearchParams('category=Volcanoes&size=Large'), {
      ...DEFAULT_SET_FILTERS,
      theme: 'Nature',
    });
    expect(params.toString()).toBe('category=Volcanoes&theme=Nature');
  });

  it('counts the active filters and lists themes once', () => {
    expect(countActiveSetFilters(DEFAULT_SET_FILTERS)).toBe(0);
    expect(
      countActiveSetFilters({ ...DEFAULT_SET_FILTERS, search: ' x ', size: 'Large', sort: 'name' }),
    ).toBe(2);
    expect(setThemes(SETS)).toEqual(['Food', 'History', 'Nature', 'Science']);
  });
});
