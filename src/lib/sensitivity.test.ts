/**
 * lib/sensitivity.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for sensitive-topic detection: explicit adult/graphic signals
 * flag, mainstream catalogue topics (including clinical anatomy) never do.
 */

import { describe, expect, it } from 'vitest';

import { isSensitiveArticle } from './sensitivity';

describe('isSensitiveArticle', () => {
  it('flags explicit adult signals in any metadata field', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Pornography' })).toBe(true);
    expect(
      isSensitiveArticle({ wikiTitle: 'Blue Movie', description: 'American erotic drama film' }),
    ).toBe(true);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Muse',
        categories: ['Depictions of nudity in art', 'Paintings'],
      }),
    ).toBe(true);
  });

  it('flags graphic signals', () => {
    expect(
      isSensitiveArticle({ wikiTitle: 'Grand Guignol', description: 'Theatre of gore and horror' }),
    ).toBe(true);
    expect(isSensitiveArticle({ wikiTitle: 'Catacombs', categories: ['Corpses'] })).toBe(true);
  });

  it('matches case-insensitively', () => {
    expect(isSensitiveArticle({ wikiTitle: 'EROTIC thriller' })).toBe(true);
  });

  it('leaves the mainstream catalogue (and clinical anatomy) unflagged', () => {
    for (const title of [
      'Mona Lisa',
      'Heart',
      'Brain',
      'DNA',
      'Evolution',
      'Breast cancer awareness',
      'The Great Wave off Kanagawa',
      'Marilyn Monroe',
      'Titanic',
      'Anatomy',
    ]) {
      expect(isSensitiveArticle({ wikiTitle: title })).toBe(false);
    }
    expect(
      isSensitiveArticle({
        wikiTitle: 'Heart',
        description: 'Muscular organ pumping blood',
        categories: ['Cardiology', 'Organs'],
      }),
    ).toBe(false);
  });

  it('tolerates missing metadata', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Mars' })).toBe(false);
    expect(isSensitiveArticle({ wikiTitle: 'Mars', description: null, categories: null })).toBe(
      false,
    );
  });

  it('does not flag innocent words containing a signal', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Rapeseed' })).toBe(false);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Rapeseed oil',
        description: 'Vegetable oil pressed from rapeseed.',
        categories: ['Crops'],
      }),
    ).toBe(false);
  });

  it('exempts benign technical phrases without blinding the other fields', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Execution unit' })).toBe(false);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Out-of-order execution',
        categories: ['Microprocessors'],
      }),
    ).toBe(false);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Speculative execution',
        description: 'An optimization technique.',
      }),
    ).toBe(false);
    // An excluded title does not excuse a flagged category on the same card.
    expect(
      isSensitiveArticle({ wikiTitle: 'Execution unit', categories: ['Torture devices'] }),
    ).toBe(true);
  });

  it('still flags genuine execution content', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Execution of Charles I' })).toBe(true);
    expect(isSensitiveArticle({ wikiTitle: 'Capital', categories: ['Executions'] })).toBe(true);
  });

  it('flags sensitive image file categories even when the article is clean', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'Bust of Cleopatra',
        description: 'Marble bust in a Berlin museum.',
        categories: ['Hellenistic sculpture'],
        fileCategories: ['Nude art', 'Marble busts'],
      }),
    ).toBe(true);
  });

  it('leaves benign image file categories unflagged', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'Bust of Cleopatra',
        description: 'Marble bust in a Berlin museum.',
        categories: ['Hellenistic sculpture'],
        fileCategories: ['Busts in the Altes Museum Berlin', 'Self-published work'],
      }),
    ).toBe(false);
  });

  it('tolerates missing file categories (article-only verdict)', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Mars', fileCategories: null })).toBe(false);
    expect(isSensitiveArticle({ wikiTitle: 'Pornography', fileCategories: undefined })).toBe(true);
  });

  it('flags a graphic lead even when the title is clean', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'Museum of Mourning',
        description: 'Museum of funeral customs.',
        categories: ['Museums'],
        extract: 'The gallery displays corpses preserved in glass cases.',
      }),
    ).toBe(true);
  });

  it('leaves a benign lead unflagged', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'Museum of Mourning',
        description: 'Museum of funeral customs.',
        categories: ['Museums'],
        extract: 'The gallery documents nineteenth-century memorial traditions.',
      }),
    ).toBe(false);
  });

  it('tolerates a missing lead (article-only verdict)', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Mars', extract: null })).toBe(false);
    expect(isSensitiveArticle({ wikiTitle: 'Pornography', extract: undefined })).toBe(true);
  });
});
