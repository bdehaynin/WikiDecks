/**
 * components/battle-ladder.tsx
 * ---------------------------------------------------------------------------
 * Ranked Wiki Battle ladder UI: the season board (leaderboard tab), the
 * viewer's standing line (battle hub) and the rating change shown on a
 * finished battle. Rules live in `lib/battle-rating.ts`.
 */

import Link from 'next/link';
import { Crown, Swords, Trophy } from 'lucide-react';

import {
  QUICK_MATCH_UNRATED_NOTE,
  RATED_GAMES_PER_PAIR,
  seasonLabel,
  type BattleRatingResult,
} from '@/lib/battle-rating';
import type { BattleLadder, LadderEntry } from '@/lib/server/battle-ladder';
import { formatNumber } from '@/lib/format';
import { earnsMedal, formatTimeLeft, type LeaderboardScope } from '@/lib/leaderboard-hints';

import { RankedBoard, type BoardEntry } from './ranked-board';
import { BoardRules } from './rank-row';

function signed(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `−${Math.abs(delta)}`;
  return '±0';
}

/** One player's line on a finished battle: "Rating 1,020 (+20)". */
export function RatingChange({
  result,
  playerId,
}: {
  result: BattleRatingResult | null | undefined;
  playerId: string;
}) {
  if (!result?.rated) return null;
  const change = result.changes.find((entry) => entry.userId === playerId);
  if (!change) return null;
  return (
    <p className="mt-1 text-sm tabular-nums text-ink-secondary">
      Ladder rating {formatNumber(change.after)}{' '}
      <span className="font-semibold text-ink">({signed(change.after - change.before)})</span>
    </p>
  );
}

/** Why a finished battle did not move the ladder, when it did not. */
export function UnratedNote({
  result,
  attacks,
}: {
  result: BattleRatingResult | null | undefined;
  attacks: number;
}) {
  let text: string | null = null;
  if (result && !result.rated && result.reason === 'practice') {
    text = QUICK_MATCH_UNRATED_NOTE;
  } else if (result && !result.rated) {
    text = `Unrated: these two players have already played ${RATED_GAMES_PER_PAIR} ranked battles in ${seasonLabel(result.season)}.`;
  } else if (!result && attacks === 0) {
    text = 'Unrated: the battle ended before the first attack.';
  }
  return text ? <p className="text-xs text-ink-muted">{text}</p> : null;
}

export interface LadderStanding {
  season: string;
  label: string;
  rating: number;
  games: number;
  rank: number | null;
}

/** The viewer's ladder standing, shown in the battle hub. */
export function LadderStandingLine({ standing }: { standing: LadderStanding }) {
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary">
      <Trophy className="h-3.5 w-3.5 text-amber-400" aria-hidden />
      <span>
        Ranked ladder, {standing.label}:{' '}
        {standing.rank !== null ? (
          <>
            <span className="font-semibold tabular-nums text-ink">
              {formatNumber(standing.rating)}
            </span>{' '}
            · rank #{formatNumber(standing.rank)}
          </>
        ) : (
          <>
            you start at{' '}
            <span className="font-semibold tabular-nums text-ink">
              {formatNumber(standing.rating)}
            </span>
            . Finish a battle to join.
          </>
        )}
      </span>
      <Link href="/leaderboard#ladder" className="font-medium text-ink-accent hover:underline">
        View ladder
      </Link>
    </p>
  );
}

function ladderEntry(entry: LadderEntry): BoardEntry {
  return {
    userId: entry.userId,
    rank: entry.rank,
    medal: earnsMedal(entry.rank, entry.games, 1),
    name: entry.username,
    avatar: { src: entry.avatar, avatarCard: entry.avatarCard },
    detail: `${entry.wins}W · ${entry.losses}L${entry.draws > 0 ? ` · ${entry.draws}D` : ''} · peak ${formatNumber(entry.peak)}`,
    score: formatNumber(entry.rating),
  };
}

/** The top of the ladder, then the viewer's and friends' rows further down. */
export function ladderEntries(ladder: BattleLadder): BoardEntry[] {
  const rows = [...ladder.entries];
  for (const extra of [...(ladder.me ? [ladder.me] : []), ...(ladder.friends ?? [])]) {
    if (!rows.some((row) => row.userId === extra.userId)) rows.push(extra);
  }
  return rows.sort((a, b) => a.rank - b.rank).map(ladderEntry);
}

export function BattleLadderBoard({
  ladder,
  selfId,
  scope = 'everyone',
  friendIds = new Set<string>(),
  now = Date.now(),
}: {
  ladder: BattleLadder;
  selfId: string | null;
  scope?: LeaderboardScope;
  friendIds?: ReadonlySet<string>;
  now?: number;
}) {
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[2fr_1fr]">
      <section className="panel space-y-3 p-4" aria-label="Wiki Battle ladder">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
            <Swords className="h-4 w-4 text-amber-400" aria-hidden />
            Wiki Battle ladder · {ladder.label}
          </h2>
          <span className="text-xs text-slate-500">
            Season ends in {formatTimeLeft(Date.parse(ladder.endsAt) - now)}
          </span>
        </div>
        <RankedBoard
          label="Wiki Battle ladder"
          entries={ladderEntries(ladder)}
          selfId={selfId}
          scope={scope}
          friendIds={friendIds}
          free={{ hint: 'Win a ranked battle', href: '/battle', label: 'Challenge' }}
          empty={
            <div className="space-y-3 rounded-lg bg-surface-sunken px-4 py-8 text-center ring-1 ring-surface-border">
              <p className="text-sm text-ink-muted">
                No ranked battles yet this season. Battles against other players count, quick
                matches don&apos;t.
              </p>
              <Link href="/battle" className="btn-primary">
                <Swords className="h-4 w-4" aria-hidden />
                Challenge a friend
              </Link>
            </div>
          }
        />
        {ladder.myStartRating !== null ? (
          <p className="text-xs text-ink-secondary">
            You start this season at {formatNumber(ladder.myStartRating)}.
            {ladder.entries.length > 0 ? (
              <>
                {' '}
                <Link href="/battle" className="font-medium text-ink-accent hover:underline">
                  Challenge a friend
                </Link>{' '}
                to join the ladder.
              </>
            ) : null}
          </p>
        ) : null}
        <BoardRules summary="Wiki Battles against other players move your rating. Quick matches don't.">
          <p>
            Every finished Wiki Battle against another player with at least one attack is rated:
            beating a higher-rated player gains more. The same two players count up to{' '}
            {RATED_GAMES_PER_PAIR} times a season.
          </p>
          <p>Each month starts a new season, with your rating pulled halfway back to 1,000.</p>
        </BoardRules>
      </section>
      <section className="panel space-y-3 p-4" aria-label="Last season">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
          <Crown className="h-4 w-4 text-amber-400" aria-hidden />
          {ladder.previous.label} champions
        </h2>
        {ladder.previous.champions.length > 0 ? (
          <ol className="space-y-2">
            {ladder.previous.champions.map((champion, index) => (
              <li
                key={champion.username}
                className="flex items-center justify-between rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
              >
                <span className="text-sm text-ink-body">
                  <span className="mr-2 font-mono text-slate-500">{index + 1}</span>
                  {champion.username}
                </span>
                <span className="font-mono text-sm tabular-nums text-amber-700 dark:text-amber-300">
                  {formatNumber(champion.rating)}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-ink-muted">No ranked battles were played last season.</p>
        )}
      </section>
    </div>
  );
}
