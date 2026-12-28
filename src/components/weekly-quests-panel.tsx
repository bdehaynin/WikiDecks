'use client';

/**
 * components/weekly-quests-panel.tsx
 * ---------------------------------------------------------------------------
 * This week's three quests and the bonus for finishing them, one row each.
 *
 * Presentational: the Rewards section loads the board and runs the claims,
 * so its one "Rewards ready" banner can count quests and achievements
 * together.
 */

import type { WeeklyQuestBoard } from '@/lib/api-client';
import { QUEST_BONUS_ID } from '@/lib/weekly-quests';

import { REWARD_LIST, RewardRow } from './reward-row';

/** "3d 4h", then "15h", then "40m" as the reset gets close. */
export function formatQuestReset(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor(minutes / 60) % 24;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

export function WeeklyQuestsPanel({
  board,
  claiming,
  busy,
  onClaim,
}: {
  board: WeeklyQuestBoard;
  claiming: string | null;
  busy: boolean;
  onClaim: (id: string) => void;
}) {
  const { quests, bonus } = board;
  const toClaim =
    quests.some((quest) => quest.done && !quest.claimed) || (bonus.ready && !bonus.claimed);
  return (
    <section className="panel px-5 pb-2 pt-4" aria-labelledby="quests-title">
      <div className="flex items-baseline justify-between gap-2 pb-3">
        <h2 id="quests-title" className="text-lg font-semibold text-ink">
          Weekly quests
        </h2>
        <span className="text-xs text-ink-muted">
          {toClaim ? 'Claim within' : 'New quests in'} {formatQuestReset(board.resetInMs)}
        </span>
      </div>
      <ul className={REWARD_LIST}>
        {quests.map((quest) => (
          <RewardRow
            key={quest.id}
            title={quest.title}
            hint={quest.hint}
            coins={quest.coins}
            progress={quest.progress}
            goal={quest.goal}
            status={quest.claimed ? 'claimed' : quest.done ? 'ready' : 'open'}
            href={quest.href}
            claimOrigin={`quest:${quest.id}`}
            claiming={claiming === quest.id}
            disabled={busy}
            onClaim={() => onClaim(quest.id)}
          />
        ))}
        <RewardRow
          title="Finish all three"
          coins={bonus.coins}
          progress={quests.filter((quest) => quest.done || quest.claimed).length}
          goal={quests.length}
          status={bonus.claimed ? 'claimed' : bonus.ready ? 'ready' : 'open'}
          claimOrigin={`quest:${QUEST_BONUS_ID}`}
          claiming={claiming === QUEST_BONUS_ID}
          disabled={busy}
          onClaim={() => onClaim(QUEST_BONUS_ID)}
        />
      </ul>
    </section>
  );
}
