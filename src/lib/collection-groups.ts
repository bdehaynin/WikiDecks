/**
 * lib/collection-groups.ts
 * ---------------------------------------------------------------------------
 * Duplicate stacking for the collection grid.
 *
 * Copies sharing a card *and* a treatment stack into one grid cell with a
 * quantity badge; distinct treatments (standard / shiny) stay
 * separate cells so variants remain visible at a glance. Favourites, tags
 * and escrow stay per-copy - the representative (first free copy, else
 * the first one not in an auction, else the first) is what grid actions and the details modal operate on.
 */

export interface CopyStack<T> {
  /** Stable cell key: card + treatment. */
  key: string;
  cardId: string;
  copies: T[];
  /** Copy grid actions and the inspector operate on. */
  representative: T;
}

export interface CopyKeys<T> {
  cardId: (copy: T) => string;
  variant: (copy: T) => { isFullArt: boolean; isShiny: boolean };
  inAuction: (copy: T) => boolean;
  /** A copy its owner can sell or discard right away. */
  isFree?: (copy: T) => boolean;
}

/** Stack copies by card + treatment, preserving first-seen order. */
export function groupCopies<T>(copies: readonly T[], keys: CopyKeys<T>): CopyStack<T>[] {
  const groups = new Map<string, T[]>();
  for (const copy of copies) {
    const treatment = keys.variant(copy);
    const key = `${keys.cardId(copy)}||${treatment.isShiny ? 'sh' : ''}`;
    const group = groups.get(key);
    if (group) group.push(copy);
    else groups.set(key, [copy]);
  }
  return [...groups.entries()].map(([key, group]) => {
    const ordered = [...group];
    const representative =
      ordered.find((copy) => keys.isFree?.(copy)) ??
      ordered.find((copy) => !keys.inAuction(copy)) ??
      ordered[0]!;
    return { key, cardId: keys.cardId(ordered[0] as T), copies: ordered, representative };
  });
}

/** The most copies of one pile a page carries, once its piles are this many copies together. */
const LARGE_PAGE_COPIES = 1000;
const LARGE_PAGE_PILE = 20;

/**
 * One page of piles: every copy of `limit` piles, starting at pile `offset`,
 * in the order given. Cutting by copies instead split a pile over two pages
 * and left a page of duplicates nearly empty.
 */
export function pileWindow(
  copies: readonly { id: string; cardId: string; isShiny: boolean }[],
  offset: number,
  limit: number,
): { ids: string[]; piles: string[][]; pileTotal: number } {
  const piles = new Map<string, string[]>();
  for (const copy of copies) {
    const key = `${copy.cardId}:${copy.isShiny}`;
    const pile = piles.get(key);
    if (pile) pile.push(copy.id);
    else piles.set(key, [copy.id]);
  }
  const page = [...piles.values()].slice(offset, offset + limit);
  const large = page.reduce((sum, pile) => sum + pile.length, 0) > LARGE_PAGE_COPIES;
  return {
    ids: page.flatMap((pile) => (large ? pile.slice(0, LARGE_PAGE_PILE) : pile)),
    piles: page,
    pileTotal: piles.size,
  };
}

interface PickableCopy {
  userCardId: string;
  isFavorite: boolean;
  inAuction: boolean;
  lockReason?: string | null;
  inShowcase?: boolean;
  variant?: { isShiny: boolean };
  tags?: readonly string[];
}

/**
 * The ids of `count` copies to select from a pile. Copies are otherwise
 * interchangeable on screen, so the ones a player would miss least go first:
 * plain copies, then tagged ones, then shiny ones, then favorites, showcase
 * cards and copies held elsewhere.
 */
export function pickCopies(copies: readonly PickableCopy[], count: number): string[] {
  const rank = (copy: PickableCopy) =>
    copy.isFavorite || copy.inAuction || copy.lockReason || copy.inShowcase
      ? 3
      : copy.variant?.isShiny
        ? 2
        : copy.tags?.length
          ? 1
          : 0;
  return [...copies]
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, Math.max(0, count))
    .map((copy) => copy.userCardId);
}

/**
 * Disambiguating `#n` tags for pickers, keyed by copy id.
 *
 * Cards held once get no tag; the 2nd, 3rd, … copies of a card get `#2`,
 * `#3`, … in list order - regardless of treatment, so a standard copy and
 * its shiny twin read `#1` / `#2`, never two `#1`s. Returns an empty map
 * for an empty list.
 */
export function copyTags(
  copies: readonly { userCardId: string; cardId: string }[],
): Map<string, string> {
  const totals = new Map<string, number>();
  for (const copy of copies) totals.set(copy.cardId, (totals.get(copy.cardId) ?? 0) + 1);
  const seen = new Map<string, number>();
  const tags = new Map<string, string>();
  for (const copy of copies) {
    if ((totals.get(copy.cardId) ?? 0) < 2) continue;
    const n = (seen.get(copy.cardId) ?? 0) + 1;
    seen.set(copy.cardId, n);
    tags.set(copy.userCardId, `#${n}`);
  }
  return tags;
}
