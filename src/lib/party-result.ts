/**
 * lib/party-result.ts
 * ---------------------------------------------------------------------------
 * What a group battle's final screen tells a player.
 */

import { formatCount, formatPlace } from '@/lib/format';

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

/** Questions on one line of the squares, so that a full game stays three short lines. */
const SQUARES_IN_A_LINE = 5;

/** One square per answer, green when it was right, in short lines. */
export function answerSquares(knew: ReadonlyArray<boolean>): string[] {
  const squares = knew.map((one) => (one ? '🟩' : '⬛'));
  const lines = [];
  for (let i = 0; i < squares.length; i += SQUARES_IN_A_LINE)
    lines.push(squares.slice(i, i + SQUARES_IN_A_LINE).join(''));
  return lines;
}

/** What a player sends their friends about a finished game; no answer is given away. */
export function partyShareText(
  ranking: Ranked[],
  userId: string,
  knew: ReadonlyArray<boolean | null>,
): string {
  const me = ranking.find((p) => p.id === userId);
  if (ranking.every((p) => p.score === 0)) return 'Nobody scored in my group battle on WikiDecks!';
  const of = `of ${formatCount(ranking.length, 'player')} in a group battle on WikiDecks`;
  const first = wonParty(ranking, userId);
  const tied = first && ranking.filter((p) => p.rank === 1).length > 1;
  const place = formatPlace(me?.rank ?? ranking.length);
  const lines = [
    first ? `I ${tied ? 'tied for first' : 'came first'} ${of}!` : `I came ${place} ${of}.`,
  ];
  if (knew.every((one) => one !== null)) lines.push(...answerSquares(knew));
  return lines.join('\n');
}
