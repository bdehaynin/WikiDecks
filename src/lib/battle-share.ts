/**
 * lib/battle-share.ts
 * ---------------------------------------------------------------------------
 * What a player sends their friends about a finished 1v1 battle. The answers
 * are squares, like in a group battle, so no question is given away.
 */

import { answersOf, battleHighlights } from '@/lib/battle-highlights';
import { answerSquares } from '@/lib/party-result';
import type { BattleView } from '@/lib/wiki-battle';

/** Null when there is nothing to tell: nobody attacked, or somebody left before the end. */
export function battleShareText(
  view: Pick<BattleView, 'players' | 'history' | 'winnerId' | 'reason'>,
  userId: string,
): string | null {
  const rival = view.players.find((player) => player.id !== userId);
  if (!rival || view.history.length === 0) return null;
  if (view.reason !== 'ko' && view.reason !== 'hp') return null;
  // A quick match is against a player run by the game: no name to boast about.
  const against = rival.isBot ? '' : ` against ${rival.username}`;
  const lines = [
    view.winnerId === null
      ? `I drew a battle${against} on WikiDecks.`
      : view.winnerId === userId
        ? `I won a battle${against} on WikiDecks!`
        : `I lost a battle${against} on WikiDecks.`,
  ];
  const { players } = battleHighlights(view.history, [userId], view.winnerId, view.reason);
  const hit = players[0]?.biggestHit;
  if (hit) lines.push(`Biggest hit: ${hit.cardTitle}`);
  const mine = view.history.filter((turn) => turn.defenderId === userId);
  return [...lines, ...answerSquares(mine.flatMap(answersOf))].join('\n');
}
