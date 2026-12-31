/**
 * lib/recent-battles.ts
 *
 * The public "Recent battles" feed: one line per finished 1v1 battle, so the
 * battle pages show who is playing. Pure: built from a stored battle's state,
 * so the server and its tests read the same thing.
 *
 * A battle is left out when nothing happened in it (forfeited before the
 * first attack) or it has no winner. A player's battle against a player run
 * by the game is shown; two players run by the game against each other are
 * filtered out by the server query. Their battles are never rated (see
 * `battle-ladder.ts`).
 */

import { battleHighlights, type HighlightTurn } from '@/lib/battle-highlights';
import type { BattleState } from '@/lib/wiki-battle';

export interface RecentBattle {
  id: string;
  winner: { id: string; username: string };
  loser: { id: string; username: string };
  /**
   * 'ko' when the loser ran out of HP, 'hp' when it went the distance,
   * 'timeout' when the loser let their 24 h turn run out, 'forfeit' otherwise.
   */
  reason: 'ko' | 'hp' | 'forfeit' | 'timeout';
  /** The winner's HP left, as a share of their deck's HP (0–100). */
  winnerHpPercent: number;
  /** Title of the card that decided it, when there is one and it is safe to show. */
  decisiveCard: string | null;
  endedAt: string;
}

/** What the feed needs of a stored battle, a small part of its record. */
export interface FinishedBattle {
  players: Array<{ id: string; username: string; hp: number; maxHp: number }>;
  history: Array<HighlightTurn & { card: { isSensitive?: boolean } }>;
  winnerId: string | null;
  reason: BattleState['reason'];
}

/** Feed line for one finished battle, or null when it has nothing to show. */
export function recentBattleLine(
  id: string,
  state: FinishedBattle,
  endedAt: Date,
): RecentBattle | null {
  if (!state.winnerId || !state.reason || state.history.length === 0) return null;
  const winner = state.players.find((p) => p.id === state.winnerId);
  const loser = state.players.find((p) => p.id !== state.winnerId);
  if (!winner || !loser) return null;
  const highlights = battleHighlights(
    state.history,
    state.players.map((p) => p.id),
    state.winnerId,
    state.reason,
  );
  const decisive =
    highlights.decisiveTurnIndex !== null ? state.history[highlights.decisiveTurnIndex] : null;
  return {
    id,
    winner: { id: winner.id, username: winner.username },
    loser: { id: loser.id, username: loser.username },
    reason: state.reason,
    winnerHpPercent:
      winner.maxHp > 0
        ? Math.max(0, Math.min(100, Math.round((winner.hp / winner.maxHp) * 100)))
        : 0,
    decisiveCard: decisive && !decisive.card.isSensitive ? decisive.card.title : null,
    endedAt: endedAt.toISOString(),
  };
}
