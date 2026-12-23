/**
 * lib/guilds.ts
 * ---------------------------------------------------------------------------
 * Guild rules and leaderboard scoring.
 *
 * Pure module - no I/O, no database - so membership math and the ranking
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
 * card count, then username - every board is total, never partial-page
 * dependent beyond the documented candidate bound in the server helper.
 */

import { computePower, type RarityTier } from './scoring';
import { hasOffensiveWord } from '@/lib/offensive-words';
import { visibleText } from '@/lib/visible-text';

export const GUILD_ROLES = ['LEADER', 'MEMBER'] as const;

export type GuildRole = (typeof GUILD_ROLES)[number];

export const GUILD_LEADER_ROLE: GuildRole = 'LEADER';
export const GUILD_MEMBER_ROLE: GuildRole = 'MEMBER';

/** Guild name bounds: short enough for a badge, long enough to be a name. */
export const GUILD_NAME_MIN_LENGTH = 3;
export const GUILD_NAME_MAX_LENGTH = 30;

/** Guild tag: 3-4 uppercase alphanumerics (`ABC`, `WK12`). */
export const GUILD_TAG_PATTERN = /^[A-Z0-9]{3,4}$/;

/** Founding is free; retained as an API compatibility constant. */
export const GUILD_CREATE_COST = 0;

/** Roster ceiling, enforced by the join guard. */
export const GUILD_MAX_MEMBERS = 20;

/** Guild access modes. Only OPEN joins without friction today. */
export const GUILD_ACCESS_TYPES = ['OPEN', 'APPLY', 'PRIVATE'] as const;

export type GuildAccessType = (typeof GUILD_ACCESS_TYPES)[number];

/** Wishlist gifts received per member per UTC day. */
export const GIFT_DAILY_CAP = 1;

/** One showcased want per member: setting a target replaces it. */
export const WISHLIST_PER_MEMBER = 1;

/**
 * Leaderboard points per gifted card, by rarity. Rarer gifts move the
 * weekly board more - generosity scales with sacrifice.
 */
export const GIFT_POINTS_BY_RARITY: Record<RarityTier, number> = {
  COMMON: 100,
  PC: 200,
  RARE: 300,
  SUPER_RARE: 500,
  ULTRA_RARE: 1000,
  LEGENDARY: 2000,
};

export function giftPointsForRarity(rarity: RarityTier): number {
  return GIFT_POINTS_BY_RARITY[rarity] ?? 100;
}

/** Monthly points: duels/battles pay participation and victory. */
export const BATTLE_PARTICIPATION_POINTS = 5;
export const BATTLE_VICTORY_POINTS = 15;

/** Seasonal vault payouts (1st/2nd/3rd), minted at reset. */
export const MONTHLY_PAYOUTS = [5000, 3000, 1000] as const;

/** Maximum guild description length (a tagline, not a charter). */
export const GUILD_DESCRIPTION_MAX_LENGTH = 200;

/** Maximum chat message length. */
export const GUILD_MESSAGE_MAX_LENGTH = 1000;

/** Score bounty per duel won, in the same units as card power. */
export const DUEL_WIN_SCORE_POINTS = 250;

export interface GuildInput {
  name: string;
  description: string | null;
  iconUrl: string | null;
  tag: string;
  emblemConfig: Record<string, unknown> | null;
  accessType: GuildAccessType;
}

export type GuildInputError =
  | { ok: false; reason: 'NAME_REQUIRED' }
  | { ok: false; reason: 'NAME_TOO_SHORT' }
  | { ok: false; reason: 'NAME_TOO_LONG' }
  | { ok: false; reason: 'NAME_RESERVED' }
  | { ok: false; reason: 'OFFENSIVE' }
  | { ok: false; reason: 'DESCRIPTION_TOO_LONG' }
  | { ok: false; reason: 'BAD_ICON_URL' }
  | { ok: false; reason: 'BAD_TAG' }
  | { ok: false; reason: 'BAD_ACCESS' }
  | { ok: false; reason: 'BAD_EMBLEM' };

/** Words a player guild may not use, so no guild can pass for one run by the game. */
const RESERVED_GUILD_NAME_PARTS = ['wikidecks', 'runbythegame', 'newcomerslodge'];
const RESERVED_GUILD_NAMES = [
  'admin',
  'administrator',
  'moderator',
  'moderators',
  'staff',
  'support',
];

export const GUILD_NAME_RESERVED_MESSAGE =
  'That name could pass for a guild run by the game. Please choose another.';

export const GUILD_OFFENSIVE_MESSAGE =
  'The name, tag or description contains a word that is not allowed.';

/** True when a guild name could pass for the game's own (letters and digits compared). */
export function guildNameReserved(name: string): boolean {
  const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return (
    RESERVED_GUILD_NAME_PARTS.some((part) => normalized.includes(part)) ||
    RESERVED_GUILD_NAMES.includes(normalized)
  );
}

/**
 * Parse and normalise a create-guild body.
 *
 * Names are trimmed and must be 3-30 chars; descriptions are optional
 * taglines capped at 200 chars; icon URLs must be pictures on
 * Wikimedia Commons, so nobody can show others any picture from any server. Tags normalise to uppercase
 * and must be 3-4 alphanumerics; access defaults to OPEN; emblems must be
 * plain JSON objects when present.
 */
export function parseGuildInput(body: {
  name?: unknown;
  description?: unknown;
  iconUrl?: unknown;
  tag?: unknown;
  emblemConfig?: unknown;
  accessType?: unknown;
}): { ok: true; input: GuildInput } | GuildInputError {
  const name = typeof body.name === 'string' ? visibleText(body.name).replace(/\s+/g, ' ') : '';
  if (!name) return { ok: false, reason: 'NAME_REQUIRED' };
  if (name.length < GUILD_NAME_MIN_LENGTH) return { ok: false, reason: 'NAME_TOO_SHORT' };
  if (name.length > GUILD_NAME_MAX_LENGTH) return { ok: false, reason: 'NAME_TOO_LONG' };
  if (guildNameReserved(name)) return { ok: false, reason: 'NAME_RESERVED' };

  let description: string | null = null;
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string') return { ok: false, reason: 'DESCRIPTION_TOO_LONG' };
    description = visibleText(body.description) || null;
    if (description !== null && description.length > GUILD_DESCRIPTION_MAX_LENGTH) {
      return { ok: false, reason: 'DESCRIPTION_TOO_LONG' };
    }
  }

  let iconUrl: string | null = null;
  if (body.iconUrl !== undefined && body.iconUrl !== null && body.iconUrl !== '') {
    if (typeof body.iconUrl !== 'string') return { ok: false, reason: 'BAD_ICON_URL' };
    const candidate = body.iconUrl.trim();
    if (!/^https:\/\/upload\.wikimedia\.org\/.+/i.test(candidate))
      return { ok: false, reason: 'BAD_ICON_URL' };
    iconUrl = candidate;
  }

  const tag = typeof body.tag === 'string' ? body.tag.trim().toUpperCase() : '';
  if (!GUILD_TAG_PATTERN.test(tag)) return { ok: false, reason: 'BAD_TAG' };
  if ([name, tag, description ?? ''].some(hasOffensiveWord))
    return { ok: false, reason: 'OFFENSIVE' };

  const accessType =
    body.accessType === undefined || body.accessType === null || body.accessType === ''
      ? 'OPEN'
      : String(body.accessType).trim().toUpperCase();
  if (!(GUILD_ACCESS_TYPES as readonly string[]).includes(accessType)) {
    return { ok: false, reason: 'BAD_ACCESS' };
  }

  let emblemConfig: Record<string, unknown> | null = null;
  if (body.emblemConfig !== undefined && body.emblemConfig !== null) {
    if (
      typeof body.emblemConfig !== 'object' ||
      Array.isArray(body.emblemConfig) ||
      Object.keys(body.emblemConfig).length > 12
    ) {
      return { ok: false, reason: 'BAD_EMBLEM' };
    }
    emblemConfig = body.emblemConfig as Record<string, unknown>;
  }

  return {
    ok: true,
    input: {
      name,
      description,
      iconUrl,
      tag,
      emblemConfig,
      accessType: accessType as GuildAccessType,
    },
  };
}

export type MessageInputError =
  { ok: false; reason: 'CONTENT_REQUIRED' } | { ok: false; reason: 'CONTENT_TOO_LONG' };

/** Parse and normalise a chat message: trimmed, 1-1000 chars. */
export function parseMessageInput(body: {
  content?: unknown;
}): { ok: true; content: string } | MessageInputError {
  const content = typeof body.content === 'string' ? visibleText(body.content) : '';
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

/** Total power of a set of cards - the collection half of a player score. */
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
 * has members. Returns null when nobody remains - the caller then deletes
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

// ---------------------------------------------------------------------------
// Monthly board
// ---------------------------------------------------------------------------

/** `YYYY-MM` season key for a timestamp (UTC). */
export function seasonKey(now: number = Date.now()): string {
  const date = new Date(now);
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${date.getUTCFullYear()}-${month}`;
}

/** Previous season key: what a month-start cron settles. */
export function previousSeasonKey(now: number = Date.now()): string {
  const date = new Date(now);
  const firstOfMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  return seasonKey(firstOfMonth - 1);
}

/** UTC day key (`YYYY-MM-DD`) for the daily gift cap. */
export function giftDayKey(now: number = Date.now()): string {
  const date = new Date(now);
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

/**
 * Effective gifts received today: the stored count when stamped today,
 * zero otherwise. Rolls without a cron job - stale stamps read as empty.
 */
export function giftsReceivedToday(
  count: number,
  lastGiftDay: string | null,
  now: number = Date.now(),
): number {
  if (lastGiftDay !== giftDayKey(now)) return 0;
  return Math.max(0, Math.floor(count));
}

/** True when the member may still receive a gifted card today. */
export function canReceiveGift(
  count: number,
  lastGiftDay: string | null,
  now: number = Date.now(),
): boolean {
  return giftsReceivedToday(count, lastGiftDay, now) < GIFT_DAILY_CAP;
}

/**
 * Seasonal payouts for a points-descending board: the top three guilds
 * take the purse, everyone else takes pride. Ties share placement order
 * (stable sort keeps it deterministic).
 */
export function monthlyPayouts(
  board: readonly { guildId: string; monthlyPoints: number }[],
): Array<{ guildId: string; place: number; coins: number }> {
  const ordered = [...board].sort(
    (a, b) => b.monthlyPoints - a.monthlyPoints || a.guildId.localeCompare(b.guildId),
  );
  const payouts: Array<{ guildId: string; place: number; coins: number }> = [];
  let place = 0;
  let lastPoints: number | null = null;
  for (let index = 0; index < ordered.length; index += 1) {
    const entry = ordered[index];
    if (!entry || entry.monthlyPoints <= 0) break;
    if (lastPoints === null || entry.monthlyPoints !== lastPoints) {
      place = index + 1;
      lastPoints = entry.monthlyPoints;
    }
    if (place > MONTHLY_PAYOUTS.length) break;
    payouts.push({ guildId: entry.guildId, place, coins: MONTHLY_PAYOUTS[place - 1] as number });
  }
  return payouts;
}

/** Monday 00:00 UTC, inclusive; end is the next Monday, exclusive. */
export function guildWeek(now = Date.now()) {
  const date = new Date(now);
  const start =
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) -
    ((date.getUTCDay() + 6) % 7) * 86_400_000;
  return {
    key: new Date(start).toISOString().slice(0, 10),
    start: new Date(start),
    end: new Date(start + 7 * 86_400_000),
    resetInMs: start + 7 * 86_400_000 - now,
  };
}
export const WEEKLY_GUILD_REWARDS = [100, 50, 25] as const;

/**
 * Players (not run by the game) a guild needs when the week settles to take
 * a weekly reward, so a guild made alone cannot collect one every week.
 */
export const WEEKLY_REWARD_MIN_PLAYERS = 3;
export const GUILD_WIN_POINTS = 500;
/**
 * Guild and weekly points for beating a player run by the game (a quick
 * match). Lower than a win against a person: quick matches are always
 * available, so full points would let daily quick matches outscore play.
 * Lives here, beside `GUILD_WIN_POINTS`, so the leaderboard can show it.
 */
export const BOT_WIN_GUILD_POINTS = 100;
