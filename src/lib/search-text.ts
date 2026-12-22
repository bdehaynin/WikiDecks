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

/** Every accented letter, then the plain letter at the same place: SQL `translate`. */
export const ACCENTED_LETTERS = Object.values(ACCENTED).join('');
export const PLAIN_LETTERS = Object.entries(ACCENTED)
  .map(([plain, accented]) => plain.repeat(accented.length))
  .join('');

const PLAIN_BY_ACCENTED = new Map(
  [...ACCENTED_LETTERS].map((letter, index) => [letter, PLAIN_LETTERS[index]!]),
);

/** Lower case without accents, for lists searched in the browser: "Pokémon" is "pokemon". */
export function foldText(value: string): string {
  return [...typedText(value).normalize('NFC').toLowerCase()]
    .map((letter) => PLAIN_BY_ACCENTED.get(letter) ?? letter)
    .join('');
}

/** A plain word with one letter accented, each way it can be. */
export function accentSpellings(word: string): string[] {
  return [...word].flatMap((letter, index) =>
    [...(ACCENTED[letter] ?? '')].map(
      (accented) => word.slice(0, index) + accented + word.slice(index + 1),
    ),
  );
}
