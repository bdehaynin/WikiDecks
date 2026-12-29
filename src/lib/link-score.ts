/**
 * lib/link-score.ts
 *
 * How closely two articles are tied: the rule behind linked cards. Kept apart
 * from `linked-cards.ts`, which the browser loads.
 */

import type { ArticleLink } from '@/lib/article-links';
import { EXCLUDED_COLLECTION_SET_PATTERNS, isTopicalCategory } from '@/lib/categories/popular';

/** Similar articles asked of Wikipedia's search. */
export const SIMILAR_ARTICLES = 50;
/** Score from which two articles count as linked. */
export const LINKED_MIN_SCORE = 2.5;

/** What ties one article to another: how its text uses the link, and how alike the two are. */
export type LinkSignals = Pick<ArticleLink, 'lead' | 'common' | 'fact' | 'seeAlso' | 'mentions'> & {
  /** Place among the articles Wikipedia's search finds most alike, from 1; null when absent. */
  similarRank: number | null;
};

/** Subjects two articles share, without housekeeping ones or groups of people by origin or faith. */
export function sharedSubjects(a: readonly string[], b: readonly string[]): number {
  const other = new Set(b.map((category) => category.toLowerCase()));
  return a.filter(
    (category) =>
      other.has(category.toLowerCase()) &&
      isTopicalCategory(category) &&
      !EXCLUDED_COLLECTION_SET_PATTERNS.some((pattern) => pattern.test(category)),
  ).length;
}

/**
 * How closely an article is tied to another. One passing link scores 1 and is
 * not enough: the article must name the other several times, in its opening or
 * as a basic fact, or the two must be alike. Likeness alone counts only when
 * they also share a subject, such as two French streamers.
 */
export function linkScore(signals: LinkSignals, shared: number): number {
  const { lead, common, fact, seeAlso, mentions, similarRank } = signals;
  if (!mentions && !shared) return 0;
  return (
    (mentions ? 1 + Math.min(4, Math.log2(mentions)) : 0) +
    (lead ? (common ? 1 : 2) : 0) +
    (fact ? 2 : 0) +
    (seeAlso ? 2 : 0) +
    (similarRank ? 4 * (1 - similarRank / (SIMILAR_ARTICLES + 10)) : 0) +
    Math.min(2, shared)
  );
}
