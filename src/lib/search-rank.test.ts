import { describe, expect, it } from 'vitest';

import { matchNames, rankTitles, titleFitter, worthShowing, type Ranked } from './search-rank';

/** What a search shows, in order. Readers as on the live site in December 2026. */
function shown(search: string, titles: Record<string, number>): string[] {
  const fitOf = titleFitter(search);
  const found: Ranked[] = Object.entries(titles).map(([wikiTitle, pageviews]) => ({
    wikiTitle,
    pageviews,
    fit: fitOf(wikiTitle),
  }));
  const fits = worthShowing(found);
  return rankTitles(
    found.filter((one) => fits.has(one.fit)),
    search,
  ).map((one) => one.wikiTitle);
}

describe('titleFitter', () => {
  it.each([
    ['rome', 'Rome', 'exact'],
    ['beatles', 'The Beatles', 'exact'],
    ['the beatles', 'The Beatles', 'exact'],
    ['rome', 'Rome (TV series)', 'named'],
    ['rome', 'Ancient Rome', 'words'],
    ['simpson', 'The Simpsons', 'words'],
    ['rome', 'Romelu Lukaku', 'starts'],
    ['rome', 'Google Chrome', 'inside'],
    ['pokemon', 'Pokémon Red', 'words'],
    ['spider man', 'Spider-Man in film', 'words'],
    ['spiderman', 'Spider-Man', 'exact'],
    ['spiderman', 'Spider-Man in film', 'words'],
    ['jrr tolkien', 'J. R. R. Tolkien', 'exact'],
    ['mcdonalds', "McDonald's", 'exact'],
    ['rome total war', 'Rome: Total War', 'exact'],
    ['rome total war', 'Total War: Rome II', 'loose'],
    ['obama bar', 'Barack Obama', 'starts'],
    ['c++', 'C++', 'exact'],
    ['!!!', '!!! (album)', 'words'],
  ])('"%s" in "%s" is %s', (search, title, fit) => {
    expect(titleFitter(search)(title)).toBe(fit);
  });
});

describe('what a search shows', () => {
  it('leaves out titles that only hold the letters of a finished word', () => {
    expect(
      shown('rome', {
        'Google Chrome': 383_657,
        'Rolando Romero': 123_085,
        Rome: 108_884,
        'Asperger syndrome': 103_829,
        'Romelu Lukaku': 90_324,
        'Pantheon, Rome': 80_888,
        'Ancient Rome': 50_338,
      }),
    ).toEqual(['Rome', 'Pantheon, Rome', 'Ancient Rome']);
  });

  it('keeps them for a word still being typed', () => {
    expect(
      shown('napol', { Napoleon: 335_771, 'Jerald Napoles': 1_959, Indianapolis: 46_986 }),
    ).toEqual(['Napoleon', 'Jerald Napoles']);
  });

  it('falls back to letters inside a word when there is nothing else', () => {
    expect(shown('chedar', { Nebuchedarzar: 10 })).toEqual(['Nebuchedarzar']);
  });

  it('puts the title itself before better read articles', () => {
    expect(
      shown('mercury', { 'Freddie Mercury': 431_462, 'Mercury (planet)': 77_645, Mercury: 3 }),
    ).toEqual(['Mercury', 'Mercury (planet)', 'Freddie Mercury']);
  });

  it('has one exact title, the one written as typed', () => {
    const titles = { Rome: 108_884, Romé: 25, 'Ancient Rome': 50_338 };
    expect(shown('rome', titles)).toEqual(['Rome', 'Ancient Rome', 'Romé']);
    expect(shown('Romé', titles)[0]).toBe('Romé');
  });

  it('keeps a short finished word apart from the names that start like it', () => {
    expect(shown('sun', { Sun: 90_000, 'Sunny Leone': 300_000 })).toEqual(['Sun']);
  });
});

describe('matchNames', () => {
  const find = (search: string) =>
    matchNames(
      [
        { name: 'Earth sciences', about: 'Rocks and art' },
        { name: 'Art museums', about: '' },
        { name: 'Martial arts', about: '' },
      ],
      search,
      (one) => one.name,
      (one) => one.about,
    ).map((one) => one.name);

  it('goes by words of the name, then of the description, then by letters', () => {
    expect(find('')).toHaveLength(3);
    expect(find('art')).toEqual(['Art museums', 'Martial arts']);
    expect(find('rock')).toEqual(['Earth sciences']);
    expect(find('arth')).toEqual(['Earth sciences']);
  });
});
