/**
 * lib/avatar.ts
 * ---------------------------------------------------------------------------
 * Card-artwork profile pictures: pure validation and framing helpers.
 *
 * A photo is an *article* (`Card.id`), never a single copy: the setter must
 * prove the caller owns at least one `UserCard` of that article (checked
 * server-side in `lib/server/avatar.ts` - this file only validates shapes
 * and ranges). The focal point is a percentage pair rendered as CSS
 * `object-position: X% Y%` inside the circular viewport.
 *
 * No I/O, no database - everything here is unit-testable in isolation.
 */

import { resolveCardImage } from './artwork-overrides';

/** Focal range: percentages inside the artwork frame. */
export const AVATAR_FOCAL_MIN = 0;
export const AVATAR_FOCAL_MAX = 100;
/** Centred frame: the default for fresh photos and unparseable input. */
export const AVATAR_FOCAL_DEFAULT = 50;

/**
 * Clamp any value into the focal range as an integer.
 *
 * Non-finite input (NaN, undefined, strings) falls back to the centred
 * default rather than throwing - the route rejects malformed bodies first,
 * so anything reaching here is a slider rounding artefact, not an attack.
 */
export function clampAvatarFocal(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return AVATAR_FOCAL_DEFAULT;
  return Math.min(AVATAR_FOCAL_MAX, Math.max(AVATAR_FOCAL_MIN, Math.round(numeric)));
}

/** True for integers inside the focal range (no clamping, no coercion). */
export function isAvatarFocal(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= AVATAR_FOCAL_MIN &&
    value <= AVATAR_FOCAL_MAX
  );
}

/** CSS `object-position` for the circular viewport (`"32% 50%"`). */
export function avatarObjectPosition(focalX: unknown, focalY: unknown): string {
  return `${clampAvatarFocal(focalX)}% ${clampAvatarFocal(focalY)}%`;
}

export type AvatarInput =
  { kind: 'set'; cardId: string; focalX: number; focalY: number } | { kind: 'remove' };

export type AvatarInputError = 'BAD_CARD_ID' | 'BAD_FOCAL_X' | 'BAD_FOCAL_Y' | 'EMPTY_BODY';

/**
 * Parse a `POST /api/user/avatar` body.
 *
 * `{ removeAvatar: true }` clears the photo (focal fields ignored).
 * Otherwise `{ cardId, focalX?, focalY? }` sets it - focal axes default to
 * centred when omitted, but out-of-range values are rejected (not clamped)
 * so a broken slider cannot silently store a frame the user never chose.
 */
export function parseAvatarInput(
  body: unknown,
): { ok: true; input: AvatarInput } | { ok: false; reason: AvatarInputError } {
  if (typeof body !== 'object' || body === null) return { ok: false, reason: 'EMPTY_BODY' };
  const record = body as Record<string, unknown>;

  if (record['removeAvatar'] === true) return { ok: true, input: { kind: 'remove' } };

  const cardId = typeof record['cardId'] === 'string' ? record['cardId'].trim() : '';
  if (!cardId) return { ok: false, reason: 'BAD_CARD_ID' };

  const rawX = record['focalX'] ?? AVATAR_FOCAL_DEFAULT;
  const rawY = record['focalY'] ?? AVATAR_FOCAL_DEFAULT;
  // Accept numeric strings from form-encoded clients, nothing else.
  const focalX = typeof rawX === 'string' && rawX.trim() !== '' ? Number(rawX) : rawX;
  const focalY = typeof rawY === 'string' && rawY.trim() !== '' ? Number(rawY) : rawY;
  if (!isAvatarFocal(focalX)) return { ok: false, reason: 'BAD_FOCAL_X' };
  if (!isAvatarFocal(focalY)) return { ok: false, reason: 'BAD_FOCAL_Y' };

  return { ok: true, input: { kind: 'set', cardId, focalX, focalY } };
}

/**
 * The card photo as the UI renders it: resolved artwork plus frame.
 *
 * `null` when the player has no card photo - callers fall back to the
 * legacy `avatar` URL, then to the username initial.
 */
export interface AvatarCardView {
  isSensitive?: boolean;
  snippet?: string;
  categories?: string[];
  /** Null when the player has a frame but no card photo. */
  cardId: string | null;
  displayTitle: string;
  imageUrl: string | null;
  focalX: number;
  focalY: number;
  /** Frame around the picture (see `lib/profile-customization.ts`). */
  frame?: string | null;
}

/** Prisma select fragment for the photo's artwork (spread into user selects). */
export const avatarCardSelect = {
  isSensitive: true,
  snippet: true,
  categories: true,
  id: true,
  wikiTitle: true,
  displayTitle: true,
  customImageUrl: true,
  imageUrl: true,
} as const;

export interface AvatarCardRow {
  isSensitive?: boolean;
  snippet?: string;
  categories?: string[];
  id: string;
  wikiTitle: string;
  displayTitle: string;
  customImageUrl: string | null;
  imageUrl: string | null;
}

export function resolveAvatarCard(input: {
  avatarCardId: string | null | undefined;
  avatarFocalX: unknown;
  avatarFocalY: unknown;
  avatarCard?: { id: string; displayTitle: string; imageUrl: string | null } | null;
}): AvatarCardView | null {
  const cardId = typeof input.avatarCardId === 'string' ? input.avatarCardId : null;
  if (!cardId || !input.avatarCard) return null;
  return {
    cardId: input.avatarCard.id,
    displayTitle: input.avatarCard.displayTitle,
    imageUrl: input.avatarCard.imageUrl,
    focalX: clampAvatarFocal(input.avatarFocalX),
    focalY: clampAvatarFocal(input.avatarFocalY),
  };
}

/**
 * Build the client-facing photo from a user row carrying the `avatarCard`
 * relation, resolving artwork through the standard precedence (DB custom →
 * curated override → Wikipedia thumbnail) so the photo can never disagree
 * with the card grid about which image a card shows.
 */
export function toAvatarCardView(input: {
  avatarCardId: string | null;
  avatarFocalX: number;
  avatarFocalY: number;
  avatarFrame?: string | null;
  avatarCard: AvatarCardRow | null;
}): AvatarCardView | null {
  const frame = input.avatarFrame ?? null;
  if (!input.avatarCardId || !input.avatarCard) {
    // The frame goes around the initial too.
    return frame
      ? {
          cardId: null,
          displayTitle: '',
          imageUrl: null,
          focalX: AVATAR_FOCAL_DEFAULT,
          focalY: AVATAR_FOCAL_DEFAULT,
          frame,
        }
      : null;
  }
  const art = resolveCardImage({
    wikiTitle: input.avatarCard.wikiTitle,
    customImageUrl: input.avatarCard.customImageUrl,
    imageUrl: input.avatarCard.imageUrl,
  });
  return {
    cardId: input.avatarCard.id,
    displayTitle: input.avatarCard.displayTitle,
    imageUrl: art.url,
    ...(input.avatarCard.isSensitive === undefined
      ? {}
      : { isSensitive: input.avatarCard.isSensitive }),
    ...(input.avatarCard.snippet === undefined ? {} : { snippet: input.avatarCard.snippet }),
    ...(input.avatarCard.categories === undefined
      ? {}
      : { categories: input.avatarCard.categories }),
    focalX: clampAvatarFocal(input.avatarFocalX),
    focalY: clampAvatarFocal(input.avatarFocalY),
    ...(frame ? { frame } : {}),
  };
}

export type AvatarOwnership = 'ok' | 'card_not_found' | 'not_owned';

/**
 * The ownership gate behind `setUserAvatar`, dependency-free so routes and
 * tests share one decision: the article must exist, and the caller must
 * hold at least one `UserCard` copy of it. Trading the last copy away
 * later only strands the photo (it reads as the fallback until re-picked),
 * it never retroactively invalidates the write.
 */
export function evaluateAvatarOwnership(cardExists: boolean, ownedCopies: number): AvatarOwnership {
  if (!cardExists) return 'card_not_found';
  if (!Number.isFinite(ownedCopies) || Math.floor(ownedCopies) < 1) return 'not_owned';
  return 'ok';
}
