/**
 * lib/party-result.ts
 * ---------------------------------------------------------------------------
 * What a group battle's final screen tells a player.
 */

import { formatPlace } from '@/lib/format';

type Ranked = { id: string; rank: number; score: number };

/** First place, with at least one point: a game nobody answered has no winner. */
export function wonParty(ranking: Ranked[], userId: string): boolean {
  const me = ranking.find((p) => p.id === userId);
  return me?.rank === 1 && me.score > 0;
}

export function partyResult(ranking: Ranked[], userId: string): string {
  const me = ranking.find((p) => p.id === userId);
  if (!me) return '';
  if (ranking.every((p) => p.score === 0)) return 'Nobody scored';
  if (me.rank > 1) return `You finished ${formatPlace(me.rank)}`;
  return ranking.filter((p) => p.rank === 1).length > 1 ? 'You tied for first!' : 'You won!';
}
