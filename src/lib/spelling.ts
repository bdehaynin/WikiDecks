/**
 * lib/spelling.ts
 * ---------------------------------------------------------------------------
 * What a misspelled search was meant to be: "einstien" is "einstein", "harry poter" is
 * "harry potter". Compared with the titles of well-read articles, so that a correction always leads
 * to a card many people know.
 */

import { plainText } from './search-text';

export interface KnownTitle {
  title: string;
  pageviews: number;
}

/** What one wrong letter costs: a title needs this many times the readers to win over a closer one. */
const PER_LETTER = 30;
/** A short word that is in no such title can be left out, at this price: "leonardo di caprio". */
const PER_SKIPPED_WORD = 1_000;

/** Letters apart for two spellings of one sound: "obamma" is Obama before Osama. */
const SAME_SOUND = 0.5;
/** The least a guess must be worth: three wrong letters need an article everyone reads. */
const LEAST_WORTH = 50;

/** As a word sounds: "ghandi" and "gandhi", "elefant" and "elephant", "giraf" and "giraff". */
const sound = (word: string): string =>
  word
    .replaceAll('ph', 'f')
    .replace(/([bdgkr])h/g, '$1')
    .replace(/(\p{L})\1/gu, '$1');

/** Wrong letters allowed in a word that stands alone. */
function allowedAlone(typed: string, known: string): number {
  const length = Math.min(typed.length, known.length);
  if (length <= 3) return typed.length > 3 && sound(typed) === sound(known) ? SAME_SOUND : 0;
  if (length <= 5) return 1;
  return length <= 7 && typed.slice(0, 2) !== known.slice(0, 2) ? 1 : 2;
}

/** Wrong letters allowed beside a word typed right: "pit" is "Pitt" after "brad". */
const allowedBeside = (typed: string): number => (typed.length <= 3 ? 1 : 2);

/**
 * Letters missing, added, wrong or swapped with their neighbour between two words, or
 * `limit + 1` when there are more than `limit`.
 */
export function lettersApart(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, before[j - 2]! + 1);
      }
      row.push(best);
    }
    if (Math.min(...row) > limit) return limit + 1;
    before = last;
    last = row;
  }
  return Math.min(last[b.length]!, limit + 1);
}

/** Reads the known titles once, to correct many searches. */
export function spellingCorrector(
  titles: readonly KnownTitle[],
): (search: string) => string | null {
  const read = titles.map(({ title, pageviews }) => {
    const words = plainText(title).split(' ').filter(Boolean);
    // "Spider-Man" and "AC/DC" are also typed as one word.
    const joined = title
      .split(/\s+/)
      .map((part) => plainText(part))
      .filter((part) => part.includes(' '))
      .map((part) => part.replaceAll(' ', ''));
    return { words: [...words, ...joined], pageviews: Math.max(pageviews, 1) };
  });
  const vocabulary = [...new Set(read.flatMap((one) => one.words))].map(
    (known) => [known, sound(known), /\d/.test(known)] as const,
  );

  const real = new Set(vocabulary.map(([known]) => known));
  /** "leonardo di caprio" has a name cut in two. */
  const joinedUp = (words: readonly string[]): string[] =>
    words.reduce<string[]>((done, word) => {
      const last = done.at(-1);
      return last && real.has(last + word) ? [...done.slice(0, -1), last + word] : [...done, word];
    }, []);

  const correct = (typed: readonly string[]): string | null => {
    if (!typed.some((word) => word.length > 3)) return null;
    // For each typed word, the known words it can stand for.
    const near = typed.map((word) => {
      const limit = allowedBeside(word);
      const heard = sound(word);
      const number = /\d/.test(word);
      const found = new Map<string, { apart: number; alone: boolean }>();
      for (const [known, sounds, numbered] of vocabulary) {
        if (known === word) found.set(known, { apart: 0, alone: true });
        // Numbers are not misspelled: "1984" is not "1985".
        else if (!number && !numbered) {
          const apart = heard === sounds ? SAME_SOUND : lettersApart(heard, sounds, limit);
          if (apart <= limit)
            found.set(known, { apart, alone: apart <= allowedAlone(word, known) });
        }
      }
      return found;
    });
    let best: { value: number; words: string[] } | null = null;
    for (const { words, pageviews } of read) {
      let value = pageviews;
      let sure = false;
      let doubtful = false;
      const meant: string[] = [];
      for (const [index, options] of near.entries()) {
        let closest: { word: string; apart: number; alone: boolean } | null = null;
        for (const word of words) {
          const option = options.get(word);
          if (option && (!closest || option.apart < closest.apart)) closest = { word, ...option };
        }
        if (closest) {
          value /= PER_LETTER ** closest.apart;
          meant.push(closest.word);
          if (closest.alone && closest.word.length >= (closest.apart ? 4 : 3)) sure = true;
          if (!closest.alone) doubtful = true;
        } else if (/^\p{L}{1,3}$/u.test(typed[index]!)) {
          value /= PER_SKIPPED_WORD;
        } else {
          value = 0;
          break;
        }
      }
      if (doubtful && !sure) continue;
      if (meant.length && value > (best?.value ?? LEAST_WORTH)) best = { value, words: meant };
    }
    return best?.words.join(' ') ?? null;
  };

  return (search) => {
    const typed = plainText(search).split(' ').filter(Boolean).slice(0, 8);
    const meant = correct(typed) ?? correct(joinedUp(typed));
    return meant === typed.join(' ') ? null : meant;
  };
}
