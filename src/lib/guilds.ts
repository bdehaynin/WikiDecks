/**
 * lib/guilds.ts
 * ---------------------------------------------------------------------------
 * Guild rules: roles, scoring and message validation.
 *
 * Pure module — no I/O, no database — so every rule here is unit-testable.
 * It answers three questions: "is this role valid?", "how strong is this
 * collection?", and "is this chat message acceptable?" All enforcement lives
 * in the routes; this file only computes answers from plain values.
 *
 * ## Roles are strings, not an enum
 *
 * "LEADER" / "OFFICER" / "MEMBER" live in `GuildMember.role` as text, the
 * same convention as `User.subscriptionTier` and `Duel.status`: adding a
 * rank later must not require a schema migration.
 */

export const GUILD_ROLES = ['LEADER', 'OFFICER', 'MEMBER'] as const;

export type GuildRole = (typeof GUILD_ROLES)[number];

export const LEADER_ROLE: GuildRole = 'LEADER';
export const OFFICER_ROLE: GuildRole = 'OFFICER';
export const MEMBER_ROLE: GuildRole = 'MEMBER';

/** Name rules: 3–24 chars, letters/digits/spaces/underscore/hyphen. */
export const GUILD_NAME_MIN_LENGTH = 3;
export const GUILD_NAME_MAX_LENGTH = 24;
const GUILD_NAME_PATTERN = /^[a-zA-Z0-9 _-]{3,24}$/;

/** Chat message bounds. */
export const GUILD_MESSAGE_MIN_LENGTH = 1;
export const GUILD_MESSAGE_MAX_LENGTH = 500;

/** Leaderboard board sizes. */
export const LEADERBOARD_LIMIT_DEFAULT = 20;
export const LEADERBOARD_LIMIT_MAX = 50;

/** True for exactly the three known ranks (case-sensitive, by design). */
export function isGuildRole(value: unknown): value is GuildRole {
  return value === LEADER_ROLE || value === OFFICER_ROLE || value === MEMBER_ROLE;
}

/**
 * Rank order for promotion comparisons. Higher commands lower; equal ranks
 * never command each other.
 */
const GUILD_ROLE_RANKS: Record<GuildRole, number> = {
  [LEADER_ROLE]: 2,
  [OFFICER_ROLE]: 1,
  [MEMBER_ROLE]: 0,
};

export function guildRoleRank(role: GuildRole): number {
  return GUILD_ROLE_RANKS[role];
}

/**
 * Whether `actor` may change `target`'s role.
 *
 * Only the leader manages roles, and leadership transfer is a swap: the old
 * leader steps down to OFFICER in the same transaction (see the role route).
 * Officers moderate chat in a future iteration — today the rank exists so
 * the ladder has a middle rung, not as dead weight.
 */
export function canManageRoles(actor: GuildRole): boolean {
  return actor === LEADER_ROLE;
}

/**
 * Validate a new guild name. Returns an error message or null.
 *
 * Names are unique (case handling is the database's: `Guild.name` is unique),
 * so this checks shape only — collisions surface as 409 from the route.
 */
export function validateGuildName(name: unknown): string | null {
  if (typeof name !== 'string') return 'Guild name must be a string.';
  const trimmed = name.trim();
  if (trimmed.length < GUILD_NAME_MIN_LENGTH) {
    return `Guild name must be at least ${GUILD_NAME_MIN_LENGTH} characters.`;
  }
  if (trimmed.length > GUILD_NAME_MAX_LENGTH) {
    return `Guild name must be at most ${GUILD_NAME_MAX_LENGTH} characters.`;
  }
  if (!GUILD_NAME_PATTERN.test(trimmed)) {
    return 'Guild name may only contain letters, numbers, spaces, underscores and hyphens.';
  }
  return null;
}

/**
 * Validate chat content. Returns the trimmed message or throws nothing —
 * callers get an error string or the clean text, never an exception.
 */
export function validateMessageContent(
  content: unknown,
): { ok: true; content: string } | { ok: false; error: string } {
  if (typeof content !== 'string') {
    return { ok: false, error: 'Message content must be a string.' };
  }
  const trimmed = content.trim().replace(/\s+/g, ' ');
  if (trimmed.length < GUILD_MESSAGE_MIN_LENGTH) {
    return { ok: false, error: 'Message cannot be empty.' };
  }
  if (trimmed.length > GUILD_MESSAGE_MAX_LENGTH) {
    return {
      ok: false,
      error: `Message must be at most ${GUILD_MESSAGE_MAX_LENGTH} characters.`,
    };
  }
  return { ok: true, content: trimmed };
}

/**
 * Aggregate collection score: the sum of card power across a set of cards.
 * Power already folds in rarity (`computePower`), so a Legendary punches
 * above a Common with identical ATK/DEF — exactly what a leaderboard wants.
 */
export function scoreCollection(cards: ReadonlyArray<{ power: number }>): number {
  let total = 0;
  for (const card of cards) {
    if (Number.isFinite(card.power) && card.power > 0) total += Math.round(card.power);
  }
  return total;
}

export interface RankedEntry {
  id: string;
  score: number;
}

/**
 * Order a board highest-score first, breaking ties by id for determinism.
 * Pagination order must be stable across requests, or ranks would jitter
 * between page loads whenever two players tie.
 */
export function rankBoard<T extends RankedEntry>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
