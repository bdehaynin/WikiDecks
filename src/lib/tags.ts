/**
 * lib/tags.ts
 * ---------------------------------------------------------------------------
 * Player-defined card tags: validation and normalisation.
 *
 * Pure module - no I/O. Tags live on `UserCard.tags` (a Postgres scalar
 * list) and are replaced whole by `POST /api/collection/tags`, so parsing
 * here is the single contract both client previews and the route enforce.
 *
 * ## Rules
 *
 * Trimmed, leading `#` characters stripped (tags are stored bare - the UI
 * renders the `#` prefix), inner whitespace collapsed, at most 48 chars
 * each and 10 per card, de-duplicated case-insensitively (first casing
 * wins). Blank and non-string entries are dropped silently - a picker that
 * sends `["", null]` means "no tags", not "bad request". Only genuinely
 * over-long text and oversized sets are rejected.
 */

import { visibleText } from '@/lib/visible-text';

export const TAG_MAX_LENGTH = 48;
export const MAX_TAGS_PER_CARD = 10;

/** Strip the `#` prefixes a player may paste in (`##fire` → `fire`). */
export function stripTagHashes(tag: string): string {
  return tag.replace(/^#+/, '');
}

/** Clean one tag, or null when it carries no content or is too long. */
export function normalizeTag(tag: unknown): string | null {
  if (typeof tag !== 'string') return null;
  const clean = stripTagHashes(visibleText(tag)).trim().replace(/\s+/g, ' ');
  if (clean.length === 0 || clean.length > TAG_MAX_LENGTH) return null;
  return clean;
}

export type TagListError =
  | { ok: false; reason: 'NOT_AN_ARRAY' }
  | { ok: false; reason: 'TAG_TOO_LONG'; tag: string }
  | { ok: false; reason: 'TOO_MANY_TAGS'; limit: number };

/**
 * Parse a full replacement tag set.
 *
 * Over-long entries fail the whole set (silently truncating user text would
 * corrupt meaning); everything else is cleaned and de-duplicated.
 */
export function parseTagList(tags: unknown): { ok: true; tags: string[] } | TagListError {
  if (!Array.isArray(tags)) return { ok: false, reason: 'NOT_AN_ARRAY' };

  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const entry of tags) {
    if (typeof entry !== 'string') continue;
    const trimmed = stripTagHashes(visibleText(entry)).trim().replace(/\s+/g, ' ');
    if (trimmed.length === 0) continue;
    if (trimmed.length > TAG_MAX_LENGTH) return { ok: false, reason: 'TAG_TOO_LONG', tag: trimmed };
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    cleaned.push(trimmed);
  }

  if (cleaned.length > MAX_TAGS_PER_CARD) {
    return { ok: false, reason: 'TOO_MANY_TAGS', limit: MAX_TAGS_PER_CARD };
  }
  return { ok: true, tags: cleaned };
}

/** One entry per tag, whatever its casing: the first spelling wins. */
export function uniqueTags(tags: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const tag of tags) if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  return [...seen.values()];
}
