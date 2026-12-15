/**
 * lib/packs/theme-imports.ts
 * ---------------------------------------------------------------------------
 * Which articles to import so a rotating theme has enough Commons and
 * Uncommons.
 *
 * The daily catalogue import walks Wikipedia from the most read articles
 * down, so most little-read articles (the Commons and Uncommons) have no card
 * yet and a narrow theme can hold only a handful of them. Before a theme goes
 * on sale, the import lists the members of the theme's own Wikipedia
 * categories and imports the ones that have no card. The plan here is pure;
 * `lib/server/rotating-theme-imports.ts` does the reading and writing.
 */

import {
  activeRotation,
  nextRotatingTheme,
  type RotatingThemeDefinition,
} from './rotation';

/** Commons plus Uncommons a theme should hold before no more are queued. */
export const THEME_LOW_TIER_TARGET = 150;
/** Theme categories listed on Wikipedia per seeding (the theme's largest first). */
export const THEME_SEED_CATEGORIES = 15;
/** Articles queued for one theme per seeding. */
export const THEME_SEED_LIMIT = 300;
/** A theme is not queued again sooner than this after its last seeding. */
export const THEME_RESEED_AFTER_MS = 6 * 24 * 60 * 60 * 1000;

/** Overviews and lists are not one subject, so they make poor cards. */
const NOT_A_SUBJECT = /^(lists?|index|outline|timeline|glossary|bibliography) of /i;

/** The themes on sale now (newest first), then next week's, each once. */
export function themesToSeed(now: Date = new Date()): RotatingThemeDefinition[] {
  const themes = activeRotation(now).map((entry) => entry.theme);
  const next = nextRotatingTheme(now)?.theme;
  if (next) themes.push(next);
  const seen = new Set<string>();
  return themes.filter((theme) => {
    if (seen.has(theme.slug)) return false;
    seen.add(theme.slug);
    return true;
  });
}

/** Why a theme is not queued this time, or `null` when it should be. */
export function themeSeedSkipReason(input: {
  built: boolean;
  lowTierCards: number;
  lastQueuedAt: Date | null;
  now: Date;
}): 'not-built' | 'full' | 'recent' | null {
  if (!input.built) return 'not-built';
  if (input.lowTierCards >= THEME_LOW_TIER_TARGET) return 'full';
  if (
    input.lastQueuedAt &&
    input.now.getTime() - input.lastQueuedAt.getTime() < THEME_RESEED_AFTER_MS
  )
    return 'recent';
  return null;
}

export interface CategoryMembers {
  category: string;
  titles: readonly string[];
}

export interface ThemeImportPick {
  wikiTitle: string;
  sourceCategory: string;
}

/**
 * Up to `limit` articles to queue, taken in turn from each category so one
 * large category does not crowd out the others. Skips titles in `skip` (they
 * already have a card or are queued), lists and overviews, repeats, and
 * anything `isArticle` rejects.
 */
export function pickThemeImports(
  members: readonly CategoryMembers[],
  skip: ReadonlySet<string>,
  limit: number,
  isArticle: (title: string) => boolean = () => true,
): ThemeImportPick[] {
  const picks: ThemeImportPick[] = [];
  const taken = new Set<string>();
  const queues = members.map((entry) => ({ category: entry.category, titles: [...entry.titles] }));
  let progressed = true;
  while (picks.length < limit && progressed) {
    progressed = false;
    for (const queue of queues) {
      if (picks.length >= limit) break;
      while (queue.titles.length) {
        const title = queue.titles.shift()!.trim();
        if (!title || taken.has(title) || skip.has(title)) continue;
        if (NOT_A_SUBJECT.test(title) || !isArticle(title)) continue;
        taken.add(title);
        picks.push({ wikiTitle: title, sourceCategory: queue.category });
        progressed = true;
        break;
      }
    }
  }
  return picks;
}
