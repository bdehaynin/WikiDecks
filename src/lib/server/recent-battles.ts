/**
 * lib/server/recent-battles.ts
 * ---------------------------------------------------------------------------
 * The latest finished 1v1 battles across the game, for the public "Recent
 * battles" feed (see `lib/recent-battles.ts`). Battles of a player whose
 * profile is private, and battles between two players run by the game, are
 * left out.
 */

import { prisma } from '@/lib/prisma';
import { recentBattleLine, type RecentBattle } from '@/lib/recent-battles';
import type { BattleState } from '@/lib/wiki-battle';

/** Lines the feed shows. */
export const RECENT_BATTLES_LIMIT = 8;

export async function getRecentBattles(limit = RECENT_BATTLES_LIMIT): Promise<RecentBattle[]> {
  const rows = await prisma.wikiBattle.findMany({
    where: {
      status: 'completed',
      challenger: { profilePublic: true },
      opponent: { profilePublic: true },
      // Battles between two players run by the game are not news for players.
      NOT: { challenger: { isBot: true }, opponent: { isBot: true } },
    },
    // A few spare rows for battles that have nothing to show.
    orderBy: { updatedAt: 'desc' },
    take: limit * 2,
    select: {
      id: true,
      state: true,
      updatedAt: true,
      challenger: { select: { id: true, username: true } },
      opponent: { select: { id: true, username: true } },
    },
  });
  const lines: RecentBattle[] = [];
  for (const row of rows) {
    const state = row.state as unknown as BattleState;
    // Current names: a player may have been renamed since.
    const names = new Map([row.challenger, row.opponent].map((u) => [u.id, u.username]));
    const players = state.players.map((p) => ({
      ...p,
      username: names.get(p.id) ?? p.username,
    })) as BattleState['players'];
    const line = recentBattleLine(row.id, { ...state, players }, row.updatedAt);
    if (line) lines.push(line);
    if (lines.length === limit) break;
  }
  return lines;
}
