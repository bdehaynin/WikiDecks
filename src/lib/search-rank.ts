/**
 * lib/search-rank.ts
 * ---------------------------------------------------------------------------
 * How well a title answers a Catalog search. "rome" used to list Google Chrome,
 * syndromes and Romelu Lukaku next to Rome, because each holds those letters.
 * What counts is the word itself, then how much the article is read.
 */

import { otherNames } from './search-nicknames';
import { plainText, typedText } from './search-text';
import { spellingCorrector } from './spelling';

/**
 * - `exact`: the title itself ("Rome", "The Beatles" for "beatles").
 * - `named`: the title but for what Wikipedia adds in brackets ("Rome (TV series)").
 * - `words`: holds the search as whole words ("Ancient Rome"), plurals included.
 * - `loose`: holds its words, in another order ("Total War: Rome II" for "rome total war").
 * - `starts`: a word only starts like it ("Romelu Lukaku").
 * - `inside`: the letters are somewhere in a word ("Google Chrome").
 */
export type TitleFit = 'exact' | 'named' | 'words' | 'loose' | 'starts' | 'inside';

/**
 * What one reader of such an article counts for. `exact` always comes first; its weight only says
 * whether the search is a finished word. With 6, "mercury" gives the planet before Freddie.
 */
const WEIGHT: Record<TitleFit, number> = {
  exact: 6,
  named: 6,
  words: 1,
  loose: 0.2,
  starts: 0.5,
  inside: 0.05,
};

const wordsOf = (plain: string) => plain.split(' ').filter(Boolean);
const withoutArticle = (plain: string) => plain.replace(/^(the|an?) (?=.)/, '');

/** Whether `word` is `wanted` (or its plural), or only starts with it. */
function wordFit(word: string, wanted: string): 'whole' | 'start' | null {
  if (!word.startsWith(wanted)) return null;
  return ['', 's', 'es'].includes(word.slice(wanted.length)) ? 'whole' : 'start';
}

/** Reads the search once, to compare with many titles. */
export function titleFitter(search: string): (title: string) => TitleFit {
  const typed = typedText(search).toLowerCase();
  const wanted = plainText(typed);
  const wantedWords = wordsOf(wanted);
  const joined = wantedWords.join('');
  return (title) => {
    // Punctuation alone ("!!!") has no plain form: compared as written.
    if (!joined) {
      const written = title.toLowerCase();
      return written === typed ? 'exact' : written.startsWith(typed) ? 'words' : 'inside';
    }
    const plain = plainText(title);
    if (plain === wanted || withoutArticle(plain) === wanted) return 'exact';
    // "spiderman" is "Spider-Man", "acdc" is "AC/DC".
    if (plain.replaceAll(' ', '') === joined) return 'exact';
    const bare = plainText(title.replace(/\s*\([^()]*\)$/, ''));
    if (bare === wanted || withoutArticle(bare) === wanted) return 'named';

    // Letters of consecutive words, so that "spiderman" is also "Spider-Man".
    const words = wordsOf(plain);
    let best: 'whole' | 'start' | null = null;
    for (let from = 0; from < words.length && best !== 'whole'; from += 1) {
      let run = '';
      for (let to = from; to < words.length && run.length < joined.length; to += 1) {
        run += words[to];
      }
      best = wordFit(run, joined) ?? best;
    }
    if (best === 'whole') return 'words';
    if (wantedWords.length > 1 && !best) {
      const fits = wantedWords.map((one) => {
        const found = words.map((word) => wordFit(word, one));
        return found.includes('whole') ? 'whole' : found.includes('start') ? 'start' : null;
      });
      if (fits.every((fit) => fit === 'whole')) return 'loose';
      if (fits.every(Boolean)) return 'starts';
    }
    return best ? 'starts' : 'inside';
  };
}

export interface Ranked {
  fit: TitleFit;
  pageviews: number;
  wikiTitle: string;
}

/**
 * The entries of a short list (sets, a player's cards) that a search means, in their own order: by a
 * word of the name, else of the description, else by any letters of the name.
 */
export function matchNames<T>(
  entries: readonly T[],
  search: string,
  nameOf: (entry: T) => string,
  descriptionOf: (entry: T) => string = () => '',
): T[] {
  if (!typedText(search)) return [...entries];
  const own = holdingWords(entries, search, nameOf, descriptionOf);
  if (own.length) return own;
  for (const name of otherNames(search)) {
    const meant = holdingWords(entries, name, nameOf, descriptionOf);
    if (meant.length) return meant;
  }
  const letters = plainText(search);
  const inside = entries.filter((entry) => plainText(nameOf(entry)).includes(letters));
  if (!letters || inside.length) return letters ? inside : [];
  const names = entries.map((entry) => ({ title: nameOf(entry), pageviews: 1_000_000 }));
  const corrected = spellingCorrector(names)(search);
  return corrected ? holdingWords(entries, corrected, nameOf, descriptionOf) : [];
}

/** The entries with every word of a search in their name, or else in their description. */
function holdingWords<T>(
  entries: readonly T[],
  search: string,
  nameOf: (entry: T) => string,
  descriptionOf: (entry: T) => string,
): T[] {
  const fitOf = titleFitter(search);
  const holding = (textOf: (entry: T) => string) =>
    entries.filter((entry) => fitOf(textOf(entry)) !== 'inside');
  const named = holding(nameOf);
  return named.length ? named : holding(descriptionOf);
}

/** How much an answer weighs: how well it fits, and how many people read it. */
export const score = (one: Ranked) => one.pageviews * WEIGHT[one.fit];

/** Best answer first. */
export function compareRanked(a: Ranked, b: Ranked): number {
  if ((a.fit === 'exact') !== (b.fit === 'exact')) return a.fit === 'exact' ? -1 : 1;
  return (
    score(b) - score(a) || (a.wikiTitle < b.wikiTitle ? -1 : a.wikiTitle > b.wikiTitle ? 1 : 0)
  );
}

/**
 * Best answer first, with one exact title: "Romé", a village with 25 readers, is no better an answer
 * to "rome" than "Rome (TV series)". The title written as typed wins, then the most read.
 */
export function rankTitles<T extends Ranked>(found: readonly T[], search: string): T[] {
  const typed = typedText(search).toLowerCase();
  const asTyped = (one: Ranked) => typedText(one.wikiTitle).toLowerCase() === typed;
  const [best] = found
    .filter((one) => one.fit === 'exact')
    .sort((a, b) => Number(asTyped(b)) - Number(asTyped(a)) || compareRanked(a, b));
  return found
    .map((one) => (one.fit === 'exact' && one !== best ? { ...one, fit: 'named' as const } : one))
    .sort(compareRanked);
}

/**
 * Which titles are worth showing. "rome" is a finished word: its best articles are about as popular
 * as those that only start with it, so Romelu goes. "napol" is a word being typed: Napoleon is far
 * more read than anything with "napol" itself, so he stays. Letters inside a word only count when
 * there is nothing else.
 */
export function worthShowing(found: readonly Ranked[]): Set<TitleFit> {
  const best = (starts: boolean) =>
    found.reduce(
      (most, one) =>
        one.fit !== 'inside' && (one.fit === 'starts') === starts
          ? Math.max(most, score(one))
          : most,
      -1,
    );
  const [whole, starts] = [best(false), best(true)];
  if (whole < 0 && starts < 0) return new Set(['inside']);
  const fits = new Set<TitleFit>(['exact', 'named', 'words', 'loose']);
  if (whole < starts) fits.add('starts');
  return fits;
}
