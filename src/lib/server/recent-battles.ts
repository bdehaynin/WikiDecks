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
import { readFinishedBattles } from './battle-turns';
import { cachedBoard } from './board-cache';

/** Lines the feed shows. */
export const RECENT_BATTLES_LIMIT = 8;

/** The same lines for everyone, asked for once a minute by every open battle page. */
const KEPT_MS = 30_000;

export function getRecentBattles(now = Date.now()): Promise<RecentBattle[]> {
  return cachedBoard('recent-battles', now, KEPT_MS, () => readRecentBattles());
}

async function readRecentBattles(limit = RECENT_BATTLES_LIMIT): Promise<RecentBattle[]> {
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
      updatedAt: true,
      expiresAt: true,
      challenger: { select: { id: true, username: true } },
      opponent: { select: { id: true, username: true } },
    },
  });
  const states = await readFinishedBattles(rows.map((row) => row.id));
  const lines: RecentBattle[] = [];
  for (const row of rows) {
    const state = states.get(row.id);
    if (!state) continue;
    // Current names: a player may have been renamed since.
    const names = new Map([row.challenger, row.opponent].map((u) => [u.id, u.username]));
    const players = state.players.map((p) => ({
      ...p,
      username: names.get(p.id) ?? p.username,
    }));
    // A battle lost on time ended when its clock ran out, though it is often settled (and
    // saved) days later, when someone next opens it: "2 days ago" for a battle of last week.
    const endedAt =
      state.reason === 'timeout' && row.expiresAt < row.updatedAt ? row.expiresAt : row.updatedAt;
    const line = recentBattleLine(row.id, { ...state, players }, endedAt);
    if (line) lines.push(line);
    if (lines.length === limit) break;
  }
  return lines;
}
