'use client';

/**
 * components/rankings-view.tsx
 * ---------------------------------------------------------------------------
 * The Rankings tab of Rewards: the Hall of Fame (this season, or all time),
 * this week's guilds, and the battle ladder once players have fought each
 * other this season or the last one. An empty ladder is not shown.
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import {
  getHallOfFame,
  getLadderBoard,
  getWeeklyLeaderboard,
  type HallOfFameResponse,
  type LadderResponse,
  type WeeklyLeaderboard,
} from '@/lib/api-client';
import type { LeaderboardScope } from '@/lib/leaderboard-hints';

import { BattleLadderBoard, LADDER_ANCHOR } from './battle-ladder';
import { Loaded, ScopeSwitch } from './board-frame';
import { FameTab, type FamePeriod } from './leaderboard-fame';
import { GuildsBoard } from './guilds-board';
import { useRewards } from './rewards-shell';
import { useBoard } from './use-board';

const loadSeason = () => getHallOfFame('season');
const loadAllTime = () => getHallOfFame('all');
const loadLadder = () => getLadderBoard();
const loadGuilds = () => getWeeklyLeaderboard();

export function RankingsView() {
  const { selfId } = useRewards();
  const [scope, setScope] = useState<LeaderboardScope>('everyone');
  const [ladderScope, setLadderScope] = useState<LeaderboardScope>('everyone');
  const [period, setPeriod] = useState<FamePeriod>('season');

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

  const guildBoard = useBoard<WeeklyLeaderboard>(
    loadGuilds,
    'Could not load the guild board.',
    true,
  );

  const fame = period === 'season' ? season : allTime;
  const friendKey = fame?.status === 'ok' ? fame.data.friendIds.join(',') : '';
  const friendIds = useMemo<ReadonlySet<string>>(
    () => new Set(friendKey ? friendKey.split(',') : []),
    [friendKey],
  );
  const ladder = ladderBoard?.status === 'ok' ? ladderBoard.data.ladder : null;
  const ladderPlayed =
    ladder !== null && (ladder.entries.length > 0 || ladder.previous.champions.length > 0);

  // "View ladder": the boards above are read by the browser, so the page is still short when the
  // address asks for the ladder. Go there once they have their height.
  const settled = [fame, guildBoard].every((board) => board && board.status !== 'loading');
  const ladderReady = ladderPlayed && settled;
  const ladderShown = useRef(false);
  useEffect(() => {
    // Once: another period of the board above must not pull the page back down.
    if (!ladderReady || ladderShown.current) return;
    ladderShown.current = true;
    if (window.location.hash === `#${LADDER_ANCHOR}`)
      document.getElementById(LADDER_ANCHOR)?.scrollIntoView();
  }, [ladderReady]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <FameTab
          fame={fame?.status === 'ok' ? fame.data.fame : null}
          period={period}
          onPeriod={setPeriod}
          loading={fame === null || fame.status === 'loading'}
          error={fame?.status === 'error' ? fame : null}
          selfId={selfId}
          scope={scope}
          scopeSwitch={<ScopeSwitch board="fame" scope={scope} setScope={setScope} />}
          friendIds={friendIds}
        />
        <Loaded state={guildBoard}>
          {(data) => <GuildsBoard guilds={data.guilds} lastWeek={data.lastWeek} />}
        </Loaded>
      </div>
      {ladder && ladderPlayed ? (
        <BattleLadderBoard
          ladder={ladder}
          selfId={selfId}
          scope={ladderScope}
          scopeSwitch={<ScopeSwitch board="ladder" scope={ladderScope} setScope={setLadderScope} />}
          friendIds={friendIds}
        />
      ) : null}
    </div>
  );
}
