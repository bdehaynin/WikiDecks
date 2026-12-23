/**
 * lib/search-text.ts
 * ---------------------------------------------------------------------------
 * What players type against how Wikipedia writes titles. Phones type curly
 * apostrophes ("Schindler’s List") where titles have straight ones, and titles
 * use long dashes ("Games – Men’s") that keyboards don't offer.
 */

/** A search as typed: straight quotes, single spaces, no space around it. */
export function typedText(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The same search for a `contains` or `ILIKE` on card text, where `_` stands
 * for any one character: a dash of one length then matches every other.
 */
export function cardSearch(value: string | null | undefined): string {
  const text = typedText(value);
  return /[\p{L}\p{N}]/u.test(text) ? text.replace(/[-\u2010-\u2015\u2212]/g, '_') : text;
}

/**
 * Whether the trigram indexes can narrow a search anywhere in the text: they
 * need three letters or digits in a row. "A-ha", "C++" or "!!!" have none, and
 * a `contains` on them reads every card.
 */
export function searchesInside(search: string): boolean {
  return /[\p{L}\p{N}]{3}/u.test(search);
}

/** The text itself in an `ILIKE`, where `_`, `%` and `\\` are otherwise special. */
export function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/*
 * The plain form of a title: lower case, no accents or punctuation, and dashes
 * as spaces. "Pokémon", "Spider-Man" and "McDonald's" are "pokemon",
 * "spider man" and "mcdonalds", the way most people type them.
 */

/** Accented letters by the plain letter people type for them. */
const ACCENTED: Readonly<Record<string, string>> = {
  a: 'áàâäãåā',
  c: 'çćč',
  e: 'éèêëēěę',
  g: 'ğ',
  i: 'íìîïī',
  l: 'ł',
  n: 'ñńň',
  o: 'óòôöõøō',
  r: 'ř',
  s: 'šśş',
  u: 'úùûüūů',
  y: 'ý',
  z: 'žźż',
};

const SPACES = '-_/\u2010\u2011\u2012\u2013\u2014\u2015\u2212';
const DROPPED = '\'.,:!?&"\u2018\u2019\u201C\u201D';

/**
 * For SQL `translate`: each letter of `from` becomes the one at the same place
 * in `to`, and those past its end are dropped.
 */
export const PLAIN_TRANSLATE = {
  from: Object.values(ACCENTED).join('') + SPACES + DROPPED,
  to:
    Object.entries(ACCENTED)
      .map(([plain, accented]) => plain.repeat(accented.length))
      .join('') + ' '.repeat(SPACES.length),
} as const;

const PLAIN_LETTER = new Map(
  [...PLAIN_TRANSLATE.from].map((letter, index) => [letter, PLAIN_TRANSLATE.to[index] ?? '']),
);

/** The plain form of a title or a search. */
export function plainText(value: string): string {
  return [...value.normalize('NFC').toLowerCase()]
    .map((letter) => PLAIN_LETTER.get(letter) ?? letter)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The other ways a plain word can stand in a title: one accent, or a possessive. */
export function titleSpellings(word: string): string[] {
  const accented = [...word].flatMap((letter, index) =>
    [...(ACCENTED[letter] ?? '')].map(
      (other) => word.slice(0, index) + other + word.slice(index + 1),
    ),
  );
  return /.s$/.test(word) ? [...accented, `${word.slice(0, -1)}'s`] : accented;
}
