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
