import { describe, expect, it } from 'vitest';

import {
  ACCENTED_LETTERS,
  accentSpellings,
  cardSearch,
  foldText,
  PLAIN_LETTERS,
  typedText,
} from './search-text';

it('reads phone quotes and spaces as Wikipedia writes them', () => {
  expect(typedText('  Schindler\u2019s   List ')).toBe("Schindler's List");
  expect(typedText('\u201CHeroes\u201D')).toBe('"Heroes"');
  expect(typedText(null)).toBe('');
});

it('lets a dash of any length match', () => {
  expect(cardSearch('Spider-Man')).toBe('Spider_Man');
  expect(cardSearch('Games \u2013 Men\u2019s')).toBe("Games _ Men's");
  // On its own a dash would match every card.
  expect(cardSearch(' - ')).toBe('-');
});

describe('accents', () => {
  it('folds titles and searches the same way', () => {
    expect(foldText('Pokémon')).toBe('pokemon');
    expect(foldText('  São  Paulo ')).toBe('sao paulo');
    expect(foldText('Bjo\u0308rk')).toBe('bjork');
    expect(foldText('ŁÓDŹ')).toBe('lodz');
    expect(foldText('東京')).toBe('東京');
  });

  it('keeps the two lists for SQL in step', () => {
    expect([...ACCENTED_LETTERS]).toHaveLength(PLAIN_LETTERS.length);
    expect(foldText(ACCENTED_LETTERS)).toBe(PLAIN_LETTERS);
  });

  it('spells a word with each accent it can take', () => {
    expect(accentSpellings('pele')).toContain('pelé');
    expect(accentSpellings('pele')).not.toContain('pele');
    expect(accentSpellings('mbt')).toEqual([]);
  });
});
