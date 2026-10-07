/**
 * lib/guilds.ts
 * ---------------------------------------------------------------------------
 * Guild rules and leaderboard scoring.
 *
 * Pure module — no I/O, no database — so membership math and the ranking
 * formula are unit-testable. The routes in `src/app/api/guilds/*` enforce
 * these rules inside Prisma transactions; this file only computes answers
 * from stored state.
 *
 * ## Scoring
 *
 * A player's score is their collection's total card power (the same
 * `computePower` the card face shows) plus a bounty per duel won, so both
 * collecting and fighting climb the board. A guild's score is the sum of its
 * members' scores. Leaderboards sort by score descending, breaking ties on
 * card count, then username — every board is total, never partial-page
 * dependent beyond the documented candidate bound in the server helper.
 */

import { computePower, type RarityTier } from './scoring';

export const GUILD_ROLES = ['LEADER', 'OFFICER', 'MEMBER'] as const;

export type GuildRole = (typeof GUILD_ROLES)[number];

export const GUILD_LEADER_ROLE: GuildRole = 'LEADER';
export const GUILD_MEMBER_ROLE: GuildRole = 'MEMBER';

/** Guild name bounds: short enough for a badge, long enough to be a name. */
export const GUILD_NAME_MIN_LENGTH = 3;
export const GUILD_NAME_MAX_LENGTH = 30;

/** Maximum guild description length (a tagline, not a charter). */
export const GUILD_DESCRIPTION_MAX_LENGTH = 280;

/** Maximum chat message length. */
export const GUILD_MESSAGE_MAX_LENGTH = 500;

/** Score bounty per duel won, in the same units as card power. */
export const DUEL_WIN_SCORE_POINTS = 250;

export interface GuildInput {
  name: string;
  description: string | null;
  iconUrl: string | null;
}

export type GuildInputError =
  | { ok: false; reason: 'NAME_REQUIRED' }
  | { ok: false; reason: 'NAME_TOO_SHORT' }
  | { ok: false; reason: 'NAME_TOO_LONG' }
  | { ok: false; reason: 'DESCRIPTION_TOO_LONG' }
  | { ok: false; reason: 'BAD_ICON_URL' };

/**
 * Parse and normalise a create-guild body.
 *
 * Names are trimmed and must be 3–30 chars; descriptions are optional
 * taglines capped at 280 chars; icon URLs must be http(s) so a
 * `javascript:` avatar can never be stored.
 */
export function parseGuildInput(body: {
  name?: unknown;
  description?: unknown;
  iconUrl?: unknown;
}): { ok: true; input: GuildInput } | GuildInputError {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) return { ok: false, reason: 'NAME_REQUIRED' };
  if (name.length < GUILD_NAME_MIN_LENGTH) return { ok: false, reason: 'NAME_TOO_SHORT' };
  if (name.length > GUILD_NAME_MAX_LENGTH) return { ok: false, reason: 'NAME_TOO_LONG' };

  let description: string | null = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string') return { ok: false, reason: 'DESCRIPTION_TOO_LONG' };
    description = body.description.trim() || null;
    if (description !== null && description.length > GUILD_DESCRIPTION_MAX_LENGTH) {
      return { ok: false, reason: 'DESCRIPTION_TOO_LONG' };
    }
  }

  let iconUrl: string | null = null;
  if (body.iconUrl !== undefined && body.iconUrl !== null && body.iconUrl !== '') {
    if (typeof body.iconUrl !== 'string') return { ok: false, reason: 'BAD_ICON_URL' };
    const candidate = body.iconUrl.trim();
    if (!/^https?:\/\/.+/i.test(candidate)) return { ok: false, reason: 'BAD_ICON_URL' };
    iconUrl = candidate;
  }

  return { ok: true, input: { name, description, iconUrl } };
}

export type MessageInputError =
  { ok: false; reason: 'CONTENT_REQUIRED' } | { ok: false; reason: 'CONTENT_TOO_LONG' };

/** Parse and normalise a chat message: trimmed, 1–500 chars. */
export function parseMessageInput(body: {
  content?: unknown;
}): { ok: true; content: string } | MessageInputError {
  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) return { ok: false, reason: 'CONTENT_REQUIRED' };
  if (content.length > GUILD_MESSAGE_MAX_LENGTH) {
    return { ok: false, reason: 'CONTENT_TOO_LONG' };
  }
  return { ok: true, content };
}

/** Minimal card stats needed to price a collection. */
export interface ScoreCard {
  atk: number;
  def: number;
  rarity: RarityTier;
}

/** Total power of a set of cards — the collection half of a player score. */
export function collectionValue(cards: readonly ScoreCard[]): number {
  return cards.reduce((sum, card) => sum + computePower(card.atk, card.def, card.rarity), 0);
}

/**
 * A player's leaderboard score.
 *
 * Collecting and fighting both count: collection power plus a flat bounty
 * per duel won. A duel-heavy player with a thin binder can still outrank a
 * collector who never fights.
 */
export function playerScore(collection: readonly ScoreCard[], duelsWon: number): number {
  return collectionValue(collection) + Math.max(0, Math.floor(duelsWon)) * DUEL_WIN_SCORE_POINTS;
}

/** A guild's score: the sum of its members' player scores. */
export function guildScore(memberScores: readonly number[]): number {
  return memberScores.reduce((sum, score) => sum + score, 0);
}

export interface RankedPlayer {
  userId: string;
  username: string;
  cardCount: number;
  duelsWon: number;
  score: number;
}

/**
 * Order players for the leaderboard: score first, then card count (the
 * collector wins ties), then username for a stable, deterministic board.
 */
export function rankPlayers(players: readonly RankedPlayer[]): RankedPlayer[] {
  return [...players].sort(
    (a, b) =>
      b.score - a.score || b.cardCount - a.cardCount || a.username.localeCompare(b.username),
  );
}

export interface RankedGuild {
  guildId: string;
  name: string;
  memberCount: number;
  cardCount: number;
  score: number;
}

/** Order guilds the same way: score, then roster size, then name. */
export function rankGuilds(guilds: readonly RankedGuild[]): RankedGuild[] {
  return [...guilds].sort(
    (a, b) => b.score - a.score || b.memberCount - a.memberCount || a.name.localeCompare(b.name),
  );
}

/**
 * Pick the next leader when the current leader leaves.
 *
 * The longest-standing remaining member (earliest `joinedAt`, ties broken by
 * user id) inherits command, so a guild never ends up leaderless while it
 * has members. Returns null when nobody remains — the caller then deletes
 * the empty guild instead.
 */
export function nextLeaderAfterLeave(
  remaining: readonly { userId: string; joinedAt: Date | string }[],
): string | null {
  if (remaining.length === 0) return null;
  const sorted = [...remaining].sort((a, b) => {
    const aTime =
      a.joinedAt instanceof Date ? a.joinedAt.getTime() : new Date(a.joinedAt).getTime();
    const bTime =
      b.joinedAt instanceof Date ? b.joinedAt.getTime() : new Date(b.joinedAt).getTime();
    return aTime - bTime || a.userId.localeCompare(b.userId);
  });
  return sorted[0]?.userId ?? null;
}
