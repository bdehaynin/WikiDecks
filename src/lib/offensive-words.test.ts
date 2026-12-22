import { describe, expect, it } from 'vitest';

import { hasOffensiveWord } from './offensive-words';

describe('hasOffensiveWord', () => {
  it('refuses slurs however they are written', () => {
    for (const text of ['Hitler_Fan', 'h1tler', 'H.i.t.l.e.r', 'BigNazi', 'nazi88', 'N4zi', 'KKK'])
      expect(hasOffensiveWord(text)).toBe(true);
    expect(hasOffensiveWord('We are proud nazis here')).toBe(true);
  });

  it('leaves ordinary words alone', () => {
    for (const text of [
      'Scunthorpe',
      'Therapist',
      'Ashkenazi',
      'Raccoon',
      'Grape_Fan',
      'Conspicuous',
      'Retardant',
      'Nigeria',
      'Niger River',
      'Cocktail Club',
      'Essex Readers',
      'Pedometer',
      'MarieCurie1867',
      '',
    ])
      expect(hasOffensiveWord(text)).toBe(false);
  });
});
