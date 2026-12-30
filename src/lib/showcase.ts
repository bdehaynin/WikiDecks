/** Named galleries, unlocked by collection size. Pure validation helpers. */

import {
  GALLERY_MAX_CARDS,
  SHOWCASE_GALLERIES,
  isShowcaseLayoutId,
  type ShowcaseLayoutId,
} from './showcase-layouts';

/** Base display slots every profile starts with. */
export const SHOWCASE_BASE_SLOTS = 4;
/** Ten galleries of four positions each. */
export const SHOWCASE_MAX_SLOTS = 40;
/** Legacy price constant; slots now unlock automatically without a charge. */
export const SHOWCASE_SLOT_COST = 1000;
/** Theme key assigned to every account. */
export const SHOWCASE_DEFAULT_THEME = 'default_slate';

/**
 * Whether players can open the background themes from their profile. The owner
 * shelved the themes on 2026-12-23: set this to true to bring the button back.
 */
export const SHOWCASE_THEMES_OPEN: boolean = false;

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

/** Compatibility helper: gallery capacity has no coin unlock price. */
export function showcaseUnlockCost(slots: number): number | null {
  void slots;
  return null;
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
      if (typeof entry !== 'string' || (entry !== '' && entry.trim() === '')) {
        return { ok: false, reason: 'BAD_CARDS' };
      }
      ids.push(entry);
    }
    if (ids.length > SHOWCASE_MAX_SLOTS) return { ok: false, reason: 'BAD_CARDS' };
    if (new Set(ids.filter(Boolean)).size !== ids.filter(Boolean).length)
      return { ok: false, reason: 'DUPLICATE_CARDS' };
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
  /** Whether at least one slot has a user-selected card. */
  customized: boolean;
}

/** Preserve explicit slot positions; no automatic card selection. */
export function showcaseDisplayIds(input: {
  storedIds: readonly string[];
  slots: number;
  strongestIds: readonly string[];
}): ShowcaseDisplay {
  const slots = Number.isInteger(input.slots)
    ? Math.min(Math.max(input.slots, 0), SHOWCASE_MAX_SLOTS)
    : SHOWCASE_BASE_SLOTS;
  const seen = new Set<string>();
  const picks = input.storedIds.slice(0, slots).map((id) => {
    if (!id || seen.has(id)) return '';
    seen.add(id);
    return id;
  });
  return { ids: picks, customized: picks.some(Boolean) };
}

export const SHOWCASE_MAX_GALLERIES = 10;
export const SHOWCASE_SLOTS_PER_GALLERY = 4;
export const SHOWCASE_GALLERY_NAME_MAX_LENGTH = 40;
export function galleryCountForCards(cards: number): number {
  return Math.min(10, Math.max(1, Math.ceil(Math.max(0, cards) / 5000)));
}

export interface GalleryUpdateInput {
  index: number;
  name?: string;
  layout?: ShowcaseLayoutId;
  cardIds?: string[];
}

/** Read a `PUT /api/user/showcase/gallery` body; null when any part of it is wrong. */
export function parseGalleryUpdate(body: unknown): GalleryUpdateInput | null {
  if (typeof body !== 'object' || body === null) return null;
  const { index, name, layout, cardIds } = body as Record<string, unknown>;
  if (typeof index !== 'number' || !Number.isInteger(index)) return null;
  if (index < 0 || index >= SHOWCASE_GALLERIES) return null;
  const input: GalleryUpdateInput = { index };
  if (name !== undefined) {
    if (typeof name !== 'string') return null;
    input.name = name;
  }
  if (layout !== undefined) {
    if (!isShowcaseLayoutId(layout)) return null;
    input.layout = layout;
  }
  if (cardIds !== undefined) {
    if (!Array.isArray(cardIds) || cardIds.length > GALLERY_MAX_CARDS) return null;
    const ids = cardIds.filter((id): id is string => typeof id === 'string');
    const chosen = ids.filter(Boolean);
    if (ids.length !== cardIds.length || new Set(chosen).size !== chosen.length) return null;
    input.cardIds = ids;
  }
  return input;
}

export interface ShowcaseSnapshot {
  copyId: string;
  atk: number;
  def: number;
  rarity: string;
  isShiny: boolean;
  isFullArt: boolean;
  pinnedAt: string;
}
export function readShowcaseSnapshots(value: unknown): Record<string, ShowcaseSnapshot> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, v]) =>
        v &&
        typeof v === 'object' &&
        typeof v.copyId === 'string' &&
        typeof v.atk === 'number' &&
        typeof v.def === 'number' &&
        typeof v.rarity === 'string',
    ),
  );
}
