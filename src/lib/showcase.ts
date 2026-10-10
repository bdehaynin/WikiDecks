/**
 * lib/showcase.ts
 * ---------------------------------------------------------------------------
 * Customizable profile card showcase: pure catalogue and validation.
 *
 * Slots are display positions (5 base, up to 10 via 1,000-coin unlocks).
 * Featured entries are `UserCard` ids - copies, not articles, so shiny and
 * full-art treatments show in the frame; a traded or dusted copy simply
 * drops out on read (ownership is re-validated, never trusted from
 * storage). Themes are static keys (`default_slate` and friends) prepared
 * for custom PNG/WebP assets: `assetUrl` wins over the gradient classes
 * when set, so art can land without a code change.
 *
 * No I/O, no database - everything here is unit-testable in isolation.
 */

/** Base display slots every profile starts with. */
export const SHOWCASE_BASE_SLOTS = 5;
/** Hard ceiling after coin unlocks. */
export const SHOWCASE_MAX_SLOTS = 10;
/** Flat price per extra slot, in coins. */
export const SHOWCASE_SLOT_COST = 1000;
/** Theme key assigned to every account. */
export const SHOWCASE_DEFAULT_THEME = 'default_slate';

export interface ShowcaseTheme {
  id: string;
  name: string;
  description: string;
  /** Coins to unlock (0 = free). Selecting a locked affordable theme buys it. */
  priceCoins: number;
  /** Frame background for the showcase panel (until `assetUrl` lands). */
  frameClass: string;
  /** Swatch preview for the theme picker. */
  swatchClass: string;
  /** Optional custom PNG/WebP asset - takes precedence over `frameClass`. */
  assetUrl: string | null;
}

export const SHOWCASE_THEMES: readonly ShowcaseTheme[] = [
  {
    id: 'default_slate',
    name: 'Slate Hall',
    description: 'The classic grey gallery wall. Free forever.',
    priceCoins: 0,
    frameClass: 'from-slate-700/40 via-slate-800/60 to-zinc-900/80',
    swatchClass: 'from-slate-500 to-zinc-800',
    assetUrl: null,
  },
  {
    id: 'crimson_arena',
    name: 'Crimson Arena',
    description: 'For duelists who frame their winners in red.',
    priceCoins: 1500,
    frameClass: 'from-red-900/50 via-rose-950/60 to-zinc-900/80',
    swatchClass: 'from-red-500 to-rose-900',
    assetUrl: null,
  },
  {
    id: 'ocean_depths',
    name: 'Ocean Depths',
    description: 'Deep blue for deep binders.',
    priceCoins: 1500,
    frameClass: 'from-sky-900/50 via-blue-950/60 to-zinc-900/80',
    swatchClass: 'from-sky-500 to-blue-900',
    assetUrl: null,
  },
  {
    id: 'emerald_grove',
    name: 'Emerald Grove',
    description: 'A quiet green room for loud pulls.',
    priceCoins: 2000,
    frameClass: 'from-emerald-900/50 via-green-950/60 to-zinc-900/80',
    swatchClass: 'from-emerald-500 to-green-900',
    assetUrl: null,
  },
  {
    id: 'royal_violet',
    name: 'Royal Violet',
    description: 'Legendaries only look right in purple.',
    priceCoins: 2500,
    frameClass: 'from-violet-900/50 via-purple-950/60 to-zinc-900/80',
    swatchClass: 'from-violet-500 to-purple-900',
    assetUrl: null,
  },
  {
    id: 'golden_legacy',
    name: 'Golden Legacy',
    description: 'The gilded frame for a finished collection.',
    priceCoins: 5000,
    frameClass: 'from-amber-700/50 via-yellow-900/60 to-zinc-900/80',
    swatchClass: 'from-amber-400 to-yellow-700',
    assetUrl: null,
  },
];

/** The guaranteed default theme object (first catalogue entry). */
export function defaultShowcaseTheme(): ShowcaseTheme {
  const theme = showcaseThemeById(SHOWCASE_DEFAULT_THEME);
  if (!theme) throw new Error('[showcase] default theme missing from catalogue');
  return theme;
}

/** Look up a theme by key; null for unknown ids. */
export function showcaseThemeById(themeId: string): ShowcaseTheme | null {
  return SHOWCASE_THEMES.find((theme) => theme.id === themeId) ?? null;
}

/**
 * Price to unlock the *next* slot from `slots`, or null when the showcase
 * is already at the ceiling. Flat pricing: every extra slot costs the same.
 */
export function showcaseUnlockCost(slots: number): number | null {
  if (!Number.isInteger(slots) || slots >= SHOWCASE_MAX_SLOTS) return null;
  if (slots < 0) return SHOWCASE_SLOT_COST;
  return SHOWCASE_SLOT_COST;
}

export type ShowcaseUpdateError = 'EMPTY_BODY' | 'BAD_CARDS' | 'DUPLICATE_CARDS' | 'BAD_THEME';

export interface ShowcaseUpdateInput {
  /** Ordered `UserCard` ids (may be empty = clear the picks). */
  cardIds: string[];
  /** Catalogue theme key. */
  themeId: string;
}

/**
 * Parse a `POST /api/user/showcase/update` body.
 *
 * Both keys are optional (omitted = keep the stored value); an explicit
 * empty `cardIds` clears the picks. Length is capped at the hard ceiling
 * here - the route re-checks against the caller's *unlocked* slots, which
 * this file cannot know. Unknown theme keys are rejected, never defaulted,
 * so a typo cannot silently re-skin a profile.
 */
export function parseShowcaseUpdate(
  body: unknown,
): { ok: true; input: Partial<ShowcaseUpdateInput> } | { ok: false; reason: ShowcaseUpdateError } {
  if (typeof body !== 'object' || body === null) return { ok: false, reason: 'EMPTY_BODY' };
  const record = body as Record<string, unknown>;
  const input: Partial<ShowcaseUpdateInput> = {};

  if (record['cardIds'] !== undefined) {
    if (!Array.isArray(record['cardIds'])) return { ok: false, reason: 'BAD_CARDS' };
    const ids: string[] = [];
    for (const entry of record['cardIds']) {
      if (typeof entry !== 'string' || entry.trim() === '') {
        return { ok: false, reason: 'BAD_CARDS' };
      }
      ids.push(entry);
    }
    if (ids.length > SHOWCASE_MAX_SLOTS) return { ok: false, reason: 'BAD_CARDS' };
    if (new Set(ids).size !== ids.length) return { ok: false, reason: 'DUPLICATE_CARDS' };
    input.cardIds = ids;
  }

  if (record['themeId'] !== undefined) {
    if (typeof record['themeId'] !== 'string' || !showcaseThemeById(record['themeId'])) {
      return { ok: false, reason: 'BAD_THEME' };
    }
    input.themeId = record['themeId'];
  }

  return { ok: true, input };
}

export interface ShowcaseDisplay {
  /** Ordered `UserCard` ids to render. */
  ids: string[];
  /** False when nothing was ever picked (the caller should show strongest). */
  customized: boolean;
}

/**
 * Which copies to frame: the stored picks (deduped, capped at the unlocked
 * slots) or - when nothing was ever picked - the strongest-first fallback
 * ids the caller passes in. Ownership filtering happens server-side at
 * render; this only decides *intent*.
 */
export function showcaseDisplayIds(input: {
  storedIds: readonly string[];
  slots: number;
  strongestIds: readonly string[];
}): ShowcaseDisplay {
  const slots = Number.isInteger(input.slots)
    ? Math.min(Math.max(input.slots, 0), SHOWCASE_MAX_SLOTS)
    : SHOWCASE_BASE_SLOTS;
  const seen = new Set<string>();
  const picks: string[] = [];
  for (const id of input.storedIds) {
    if (typeof id !== 'string' || id === '' || seen.has(id)) continue;
    seen.add(id);
    picks.push(id);
    if (picks.length >= slots) break;
  }
  if (picks.length > 0) return { ids: picks, customized: true };
  return { ids: input.strongestIds.slice(0, slots), customized: false };
}
