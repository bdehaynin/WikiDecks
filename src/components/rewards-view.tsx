'use client';

/**
 * components/rewards-view.tsx
 * ---------------------------------------------------------------------------
 * The Rewards tab: this week's quests, then the achievements. Two lists and
 * nothing else (owner, 2026-12-28); the guild chest is on the Guilds page.
 */

import { AchievementsView } from './achievements-view';
import { PanelLoading } from './page-loading';
import { useRewards } from './rewards-shell';
import { WeeklyQuestsPanel } from './weekly-quests-panel';

export function RewardsView() {
  const { entries, loadError, board, questsRead, questClaiming, busy, claimQuest } = useRewards();
  // Both at once: arriving one by one, the first would push the second down.
  if ((entries === null && !loadError) || !questsRead) return <PanelLoading />;
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
      {board ? (
        <WeeklyQuestsPanel
          board={board}
          claiming={questClaiming}
          busy={busy}
          onClaim={(id) => void claimQuest(id)}
        />
      ) : null}
      <AchievementsView />
    </div>
  );
}
