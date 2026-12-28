'use client';

/**
 * components/rewards-week.tsx
 * ---------------------------------------------------------------------------
 * The This week tab of Rewards: everything that starts over on Monday, in one
 * place. The quests, the guild's shared chest, where the player stands, then
 * the two weekly races side by side.
 */

import { useCallback, useEffect, useState } from 'react';

import { getGuildHome, type GuildHome } from '@/lib/api-client';
import { useVisiblePolling } from '@/lib/use-visible-polling';

import { Loaded, ScopeSwitch } from './board-frame';
import { GuildChestPanel } from './guild-chest-panel';
import { BattleRace, EmptyBoard, YourWeek } from './leaderboard-weekly';
import { PanelLoading } from './page-loading';
import { useRewards } from './rewards-shell';
import { ThemeContest } from './weekly-contest';
import { WeeklyQuestsPanel } from './weekly-quests-panel';

type Chest = NonNullable<GuildHome['home']>['chest'];

/** Undefined until read; null for a player without a guild, or when it cannot be read. */
function useGuildChest() {
  const [chest, setChest] = useState<Chest | null | undefined>(undefined);
  const load = useCallback(async () => {
    try {
      setChest((await getGuildHome()).home?.chest ?? null);
    } catch {
      // The chest is on the Guilds page too: the rest of the week still shows.
      setChest((current) => current ?? null);
    }
  }, []);
  useVisiblePolling(load, 60_000);
  return { chest, load };
}

export function RewardsWeek() {
  const { selfId, entries, loadError, board, questClaiming, claimQuest, week, scope } =
    useRewards();
  const { chest, load: loadChest } = useGuildChest();
  const settled =
    (entries !== null || loadError !== null) &&
    chest !== undefined &&
    week !== null &&
    week.status !== 'loading';

  // Links from a notification point at the contest, which was not there yet when the page opened.
  useEffect(() => {
    if (!settled || window.location.hash !== '#contest') return;
    document.getElementById('contest')?.scrollIntoView?.({ block: 'start' });
  }, [settled]);

  // All at once: arriving one by one, each part would push the next one down.
  if (!settled) return <PanelLoading />;

  const friendIds = new Set(week.status === 'ok' ? week.data.friendIds : []);
  return (
    <div className="space-y-6">
      {board ? (
        <WeeklyQuestsPanel
          board={board}
          claiming={questClaiming}
          onClaim={(id) => void claimQuest(id)}
        />
      ) : null}
      {chest ? <GuildChestPanel chest={chest} onOpened={() => void loadChest()} /> : null}
      <Loaded state={week}>
        {({ weekly, contest }) => (
          <>
            <YourWeek weekly={weekly} contest={contest} />
            <section aria-label="Weekly races" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-ink">Weekly races</h2>
                <ScopeSwitch />
              </div>
              <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
                {contest ? (
                  <ThemeContest
                    contest={contest}
                    selfId={selfId}
                    scope={scope}
                    friendIds={friendIds}
                  />
                ) : (
                  <section className="panel p-4" aria-label="Theme contest">
                    <EmptyBoard label="The Theme contest is unavailable right now. Please try again soon." />
                  </section>
                )}
                {weekly ? (
                  <BattleRace weekly={weekly} selfId={selfId} scope={scope} friendIds={friendIds} />
                ) : (
                  <section className="panel p-4" aria-label="Battle race">
                    <EmptyBoard label="The Battle race is unavailable right now. Please try again soon." />
                  </section>
                )}
              </div>
            </section>
          </>
        )}
      </Loaded>
    </div>
  );
}
