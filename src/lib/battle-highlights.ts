/**
 * lib/battle-highlights.ts
 *
 * The moments worth celebrating once a 1v1 wiki battle ends: the card that
 * decided it, each player's biggest hit and longest run of right answers.
 * Pure: derived from the public battle history, so the result screen and
 * its tests read the same numbers and nothing new is stored.
 */

export interface HighlightTurn {
  attackerId: string;
  defenderId: string;
  damage: number;
  correct: number;
  total: number;
  card: { copyId: string; title: string };
  review?: ReadonlyArray<{ correct: boolean }>;
}

export interface PlayerHighlights {
  playerId: string;
  /** The attack that took the most HP; null when every attack was defended. */
  biggestHit: { turnIndex: number; damage: number; cardTitle: string } | null;
  /** Longest run of consecutive right answers while defending. */
  bestStreak: number;
  /** Total HP taken from the opponent. */
  damageDealt: number;
  /** Defenses with every question right. */
  perfectDefenses: number;
}

export interface BattleHighlights {
  /** Index in `history` of the turn that decided the battle; null for a draw or no damage. */
  decisiveTurnIndex: number | null;
  players: PlayerHighlights[];
}

/**
 * Answers a defender gave, in play order. Turns stored before per-question
 * reviews existed fall back to `correct` right answers then the misses,
 * which can only under-count a streak.
 */
function answersOf(turn: HighlightTurn): boolean[] {
  if (turn.review && turn.review.length > 0) return turn.review.map((q) => q.correct);
  return Array.from({ length: turn.total }, (_, i) => i < turn.correct);
}

export function battleHighlights(
  history: ReadonlyArray<HighlightTurn>,
  playerIds: ReadonlyArray<string>,
  winnerId: string | null,
  reason: 'ko' | 'hp' | 'forfeit' | null,
): BattleHighlights {
  const players = playerIds.map((playerId): PlayerHighlights => {
    let biggestHit: PlayerHighlights['biggestHit'] = null;
    let damageDealt = 0;
    let bestStreak = 0;
    let streak = 0;
    let perfectDefenses = 0;
    history.forEach((turn, turnIndex) => {
      if (turn.attackerId === playerId) {
        damageDealt += turn.damage;
        if (turn.damage > 0 && (!biggestHit || turn.damage > biggestHit.damage)) {
          biggestHit = { turnIndex, damage: turn.damage, cardTitle: turn.card.title };
        }
      }
      if (turn.defenderId === playerId) {
        if (turn.total > 0 && turn.correct === turn.total) perfectDefenses += 1;
        for (const right of answersOf(turn)) {
          streak = right ? streak + 1 : 0;
          bestStreak = Math.max(bestStreak, streak);
        }
      }
    });
    return { playerId, biggestHit, bestStreak, damageDealt, perfectDefenses };
  });

  let decisiveTurnIndex: number | null = null;
  if (winnerId && reason !== 'forfeit') {
    if (reason === 'ko') {
      // The knockout blow: the winner's last attack that drew blood.
      for (let i = history.length - 1; i >= 0; i -= 1) {
        const turn = history[i]!;
        if (turn.attackerId === winnerId && turn.damage > 0) {
          decisiveTurnIndex = i;
          break;
        }
      }
    } else {
      decisiveTurnIndex =
        players.find((p) => p.playerId === winnerId)?.biggestHit?.turnIndex ?? null;
    }
  }
  return { decisiveTurnIndex, players };
}

/** Bot opponents are labelled by their name; a rematch against one is a new quick match. */
export function rematchTarget(
  opponent: { id: string; username: string },
  botSuffix: string,
): { kind: 'quick' } | { kind: 'challenge'; opponentId: string } {
  return opponent.username.endsWith(botSuffix)
    ? { kind: 'quick' }
    : { kind: 'challenge', opponentId: opponent.id };
}
