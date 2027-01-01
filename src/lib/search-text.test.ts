import { describe, expect, it } from 'vitest';

import {
  cardSearch,
  likeLiteral,
  searchesInside,
  PLAIN_TRANSLATE,
  plainText,
  titleSpellings,
  typedText,
  capitalForms,
} from './search-text';

it('reads phone quotes and spaces as Wikipedia writes them', () => {
  expect(typedText('  Schindler\u2019s   List ')).toBe("Schindler's List");
  expect(typedText('\u201CHeroes\u201D')).toBe('"Heroes"');
  expect(typedText(null)).toBe('');
});

it.each([
  ['https://en.wikipedia.org/wiki/New_York_City', 'New York City'],
  ['https://en.m.wikipedia.org/wiki/Beyonc%C3%A9#Career', 'Beyonc\u00E9'],
  ['en.wikipedia.org/wiki/AC/DC?action=raw', 'AC/DC'],
  ['https://en.wikipedia.org/w/index.php?title=Mount_Fuji&oldid=1', 'Mount Fuji'],
  ['https://en.wikipedia.org/wiki/100%', '100%'],
  ['wikipedia.org', 'wikipedia.org'],
])('reads the address %s as its article', (address, title) => {
  expect(typedText(address)).toBe(title);
});

it('drops letters nobody sees from copied text', () => {
  expect(typedText('\u200Bja\u00ADpan\uFEFF')).toBe('japan');
});

it('lets a dash of any length match', () => {
  expect(cardSearch('Spider-Man')).toBe('Spider_Man');
  expect(cardSearch('Games \u2013 Men\u2019s')).toBe("Games _ Men's");
  // On its own a dash would match every card.
  expect(cardSearch(' - ')).toBe('-');
});

describe('plain titles', () => {
  it.each([
    ['Pokémon', 'pokemon'],
    ['  São  Paulo ', 'sao paulo'],
    ['Bjo\u0308rk', 'bjork'],
    ['ŁÓDŹ', 'lodz'],
    ['Spider-Man', 'spider man'],
    ["McDonald's", 'mcdonalds'],
    ['Games – Men’s', 'games mens'],
    ['St. Louis', 'st louis'],
    ['東京', '東京'],
  ])('%s is %s', (title, plain) => {
    expect(plainText(title)).toBe(plain);
  });

  it('reads bracketed hints the way players type them', () => {
    expect(plainText('Batman (1989 film)')).toBe('batman 1989 film');
    expect(plainText('Spy × Family')).toBe('spy x family');
  });

  it('keeps the SQL form in step: what `to` lacks is only punctuation to drop', () => {
    const { from, to } = PLAIN_TRANSLATE;
    expect(new Set(from).size).toBe(from.length);
    expect([...from].slice(to.length).join('')).toMatch(/^[^\p{L}\p{N}]+$/u);
  });

  it('spells a word the other ways a title can', () => {
    expect(titleSpellings('pele')).toContain('pelé');
    expect(titleSpellings('pele')).not.toContain('pele');
    expect(titleSpellings('levis')).toContain("levi's");
    expect(titleSpellings('mbt')).toEqual([]);
  });
});

it('knows which searches the trigram indexes can narrow', () => {
  for (const text of ['war', 'Spider_Man', 'C++ language', 'été']) {
    expect(searchesInside(text), text).toBe(true);
  }
  for (const text of ['a_ha', 'C++', '!!!', 'a b c', '']) {
    expect(searchesInside(text), text).toBe(false);
  }
  expect(likeLiteral('a_b 100%')).toBe('a\\_b 100\\%');
});

describe('capitalForms', () => {
  it('asks for every mix of capitals of a short text', () => {
    expect(capitalForms('of').sort()).toEqual(['OF', 'Of', 'oF', 'of']);
    expect(capitalForms('10')).toEqual(['10']);
    expect(capitalForms('a-ha')).toHaveLength(8);
    expect(capitalForms('é')).toEqual(['é', 'É']);
    expect(capitalForms('ß')).toEqual(['ß']);
  });

  it('asks for the usual spellings of a long one', () => {
    expect(capitalForms('the office')).toEqual([
      'the office',
      'The office',
      'The Office',
      'THE OFFICE',
    ]);
  });
});
