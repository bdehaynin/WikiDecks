/**
 * lib/achievements.ts
 * ---------------------------------------------------------------------------
 * The achievement catalogue: stable codes plus display metadata.
 *
 * Pure module — no I/O. The codes are the contract: `Achievement.code` is
 * unique in the database and the award helper upserts catalogue rows by code,
 * so renaming a code would orphan existing unlocks. Add codes freely; never
 * repurpose one.
 */

export interface AchievementDefinition {
  code: string;
  name: string;
  description: string;
}

export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  {
    code: 'GUILD_FOUNDER',
    name: 'Guild Founder',
    description: 'Founded a guild and took command as its first leader.',
  },
  {
    code: 'GUILD_MEMBER',
    name: 'Team Player',
    description: 'Joined a guild.',
  },
  {
    code: 'GUILD_VOICE',
    name: 'Guild Voice',
    description: 'Sent a first message in the guild chat.',
  },
  {
    code: 'GUILD_VETERAN',
    name: 'Guild Veteran',
    description: 'Belonged to a guild of five or more members.',
  },
];

/** Codes earnable through the current routes (all of them, for now). */
export const ACHIEVEMENT_CODES = ACHIEVEMENTS.map((entry) => entry.code);

export function achievementByCode(code: string): AchievementDefinition | null {
  return ACHIEVEMENTS.find((entry) => entry.code === code) ?? null;
}
