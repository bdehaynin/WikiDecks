import { expect, it } from 'vitest';
import { otherNames, shortens } from './search-nicknames';
import { matchNames } from './search-rank';

it.each([
  ['WW2', ['World War II']],
  ['9/11', ['September 11 attacks']],
  ['world war 2', ['world war ii']],
  ['Rocky IV', ['rocky 4']],
  ['gta 5', ['grand theft auto 5', 'grand theft auto v']],
  ['rome', []],
  ['iphone x', []],
  ['7 rings', []],
  ['apollo 11', ['apollo xi']],
  ['constructor', []],
])('%s', (typed, names) => {
  expect(otherNames(typed)).toEqual(names);
});

it('finds a set by a nickname or a misspelled name', () => {
  const sets = ['World War II battles', 'Dinosaurs', 'Greek gods'];
  const find = (typed: string) => matchNames(sets, typed, (name) => name);
  expect(find('ww2')).toEqual(['World War II battles']);
  expect(find('dinosuars')).toEqual(['Dinosaurs']);
  expect(find('volcano')).toEqual([]);
});

it('tells an abbreviation from the start of a word', () => {
  expect(shortens('cia', 'Central Intelligence Agency')).toBe(true);
  expect(shortens('FBI', 'Federal Bureau of Investigation')).toBe(true);
  expect(shortens('napol', 'Naples')).toBe(false);
});
