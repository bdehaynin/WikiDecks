/**
 * lib/offensive-words.ts
 * ---------------------------------------------------------------------------
 * Words refused in the names every player sees: player names, guild names,
 * tags and descriptions. The list is short on purpose: hate slurs and sexual
 * violence only, so ordinary names are never refused by accident. A deployment
 * adds its own player names through `USERNAME_BLOCKED_WORDS`.
 */

/** Refused wherever they appear, even joined to other words. */
const ANYWHERE = ['nigger', 'nigga', 'faggot', 'hitler', 'whitepower', 'childporn', 'siegheil'];

/** Refused only as a whole word: these also sit inside innocent ones ("therapist"). */
const WHOLE_WORD = new Set([
  ...['fag', 'fags', 'kike', 'kikes', 'spic', 'spics', 'wetback', 'tranny', 'gook', 'gooks'],
  ...['nazi', 'nazis', 'kkk', 'cunt', 'cunts', 'rape', 'rapes', 'raping', 'rapist', 'rapists'],
  ...['pedo', 'pedos', 'pedophile', 'paedophile', 'coon', 'coons', 'retard', 'retards'],
]);

const LOOKALIKES: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};

/** True when a text contains a refused word, also written with digits, dots or accents. */
export function hasOffensiveWord(text: string): boolean {
  const plain = text.normalize('NFKD').replace(/\p{M}/gu, '');
  const read = (value: string) =>
    value.toLowerCase().replace(/[013457@$]/g, (character) => LOOKALIKES[character] ?? character);

  const words = plain
    // "BigNazi" and "Nazi88" are read word by word too.
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}@$]+/u)
    .flatMap((word) => [read(word), word.toLowerCase().replace(/^\d+|\d+$/g, '')]);
  if (words.some((word) => WHOLE_WORD.has(word))) return true;

  const joined = read(plain).replace(/[^a-z]/g, '');
  return ANYWHERE.some((word) => joined.includes(word));
}
