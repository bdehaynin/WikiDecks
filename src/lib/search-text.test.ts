import { expect, it } from 'vitest';

import { cardSearch, typedText } from './search-text';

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
