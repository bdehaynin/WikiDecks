'use client';

/**
 * components/rankings-view.tsx
 * ---------------------------------------------------------------------------
 * The Rankings tab of Rewards: the Hall of Fame (this season, or all time),
 * this week's guilds, and the battle ladder once players have fought each
 * other this season or the last one. An empty ladder is not shown.
 */

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import {
  getHallOfFame,
  getLadderBoard,
  type HallOfFameResponse,
  type LadderResponse,
} from '@/lib/api-client';

import { BattleLadderBoard } from './battle-ladder';
import { Loaded, ScopeSwitch } from './board-frame';
import { FameTab, type FamePeriod } from './leaderboard-fame';
import { GuildsBoard } from './leaderboard-weekly';
import { useRewards } from './rewards-shell';
import { useBoard } from './use-board';

const loadSeason = () => getHallOfFame('season');
const loadAllTime = () => getHallOfFame('all');
const loadLadder = () => getLadderBoard();

/** Tabs of the old Leaderboard page that now live on This week. */
const WEEK_HASHES = new Set(['#weekly', '#week', '#contest']);

export function RankingsView() {
  const router = useRouter();
  const { selfId, week, scope } = useRewards();
  const [period, setPeriod] = useState<FamePeriod>('season');

  // An old /leaderboard#contest link arrives here with its # still on it.
  useEffect(() => {
    const { hash } = window.location;
    if (WEEK_HASHES.has(hash)) router.replace(`/rewards${hash === '#contest' ? hash : ''}`);
  }, [router]);

  const season = useBoard<HallOfFameResponse>(
    loadSeason,
    'Could not load the Hall of Fame.',
    period === 'season',
  );
  const allTime = useBoard<HallOfFameResponse>(
    loadAllTime,
    'Could not load the Hall of Fame.',
    period === 'all',
  );
  const ladderBoard = useBoard<LadderResponse>(
    loadLadder,
    'Could not load the battle ladder.',
    true,
  );

  const fame = period === 'season' ? season : allTime;
  const friendKey = fame?.status === 'ok' ? fame.data.friendIds.join(',') : '';
  const friendIds = useMemo<ReadonlySet<string>>(
    () => new Set(friendKey ? friendKey.split(',') : []),
    [friendKey],
  );
  const seasonLabel =
    [season, allTime].flatMap((board) =>
      board?.status === 'ok' ? [board.data.fame.seasonLabel] : [],
    )[0] ?? null;
  const ladder = ladderBoard?.status === 'ok' ? ladderBoard.data.ladder : null;
  const ladderPlayed =
    ladder !== null && (ladder.entries.length > 0 || ladder.previous.champions.length > 0);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <ScopeSwitch />
      </div>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <FameTab
          fame={fame?.status === 'ok' ? fame.data.fame : null}
          period={period}
          seasonLabel={seasonLabel}
          onPeriod={setPeriod}
          loading={fame === null || fame.status === 'loading'}
          error={fame?.status === 'error' ? fame : null}
          selfId={selfId}
          scope={scope}
          friendIds={friendIds}
        />
        {scope === 'everyone' ? (
          <Loaded state={week}>{(data) => <GuildsBoard guilds={data.guilds} />}</Loaded>
        ) : null}
      </div>
      {ladder && ladderPlayed ? (
        <BattleLadderBoard ladder={ladder} selfId={selfId} scope={scope} friendIds={friendIds} />
      ) : null}
    </div>
  );
}
