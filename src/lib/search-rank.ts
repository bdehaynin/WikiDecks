/**
 * lib/search-rank.ts
 * ---------------------------------------------------------------------------
 * How well a title answers a Catalog search. "rome" used to list Google Chrome,
 * syndromes and Romelu Lukaku next to Rome, because each holds those letters.
 * What counts is the word itself, then how much the article is read.
 */

import { plainText, typedText } from './search-text';

/**
 * - `exact`: the title itself ("Rome", "The Beatles" for "beatles").
 * - `named`: the title but for what Wikipedia adds in brackets ("Rome (TV series)").
 * - `words`: holds the search as whole words ("Ancient Rome"), plurals included.
 * - `loose`: holds its words, in another order ("Total War: Rome II" for "rome total war").
 * - `starts`: a word only starts like it ("Romelu Lukaku").
 * - `inside`: the letters are somewhere in a word ("Google Chrome").
 */
export type TitleFit = 'exact' | 'named' | 'words' | 'loose' | 'starts' | 'inside';

/** How many readers one reader of such an article is worth; `exact` always comes first. */
const WEIGHT: Record<TitleFit, number> = {
  exact: 1,
  named: 5,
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

/** Best answer first. */
export function compareRanked(a: Ranked, b: Ranked): number {
  if ((a.fit === 'exact') !== (b.fit === 'exact')) return a.fit === 'exact' ? -1 : 1;
  return (
    b.pageviews * WEIGHT[b.fit] - a.pageviews * WEIGHT[a.fit] ||
    (a.wikiTitle < b.wikiTitle ? -1 : a.wikiTitle > b.wikiTitle ? 1 : 0)
  );
}

/**
 * Which titles are worth showing. "rome" is a finished word: its best read article is about as
 * popular as those that only start with it, so Romelu goes. "napol" is a word being typed: Napoleon
 * is far more read than anything with "napol" itself, so he stays. Letters inside a word only count
 * when there is nothing else.
 */
export function worthShowing(found: readonly Ranked[]): Set<TitleFit> {
  const top = (...fits: TitleFit[]) =>
    found.reduce(
      (most, one) => (fits.includes(one.fit) ? Math.max(most, one.pageviews) : most),
      -1,
    );
  const whole = top('exact', 'named', 'words', 'loose');
  const starts = top('starts');
  if (whole < 0 && starts < 0) return new Set(['inside']);
  const fits = new Set<TitleFit>(['exact', 'named', 'words', 'loose']);
  if (whole < starts * WEIGHT.starts) fits.add('starts');
  return fits;
}
