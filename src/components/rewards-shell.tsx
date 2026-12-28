'use client';

/**
 * components/rewards-shell.tsx
 * ---------------------------------------------------------------------------
 * The frame of the Rewards section: its tabs, one "Rewards ready" banner over
 * This week and Achievements, and the rewards themselves. They are held here,
 * above the tabs, so "Claim all" collects achievements and weekly quests
 * together and changing tab does not read everything again.
 *
 * Progress is evaluated server-side on every load, so the bars and the claim
 * payouts read the same truth. Claiming writes the server balance into
 * `PlayerProvider`; the client never computes coins itself.
 */

import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Award, Loader2, LogIn, Trophy } from 'lucide-react';

import {
  ApiError,
  claimAchievement,
  claimAllAchievements,
  claimWeeklyQuest,
  errorMessage,
  getAchievementProgress,
  getWeeklyLeaderboard,
  getWeeklyQuests,
  type AchievementEntry,
  type WeeklyLeaderboard,
  type WeeklyQuestBoard,
} from '@/lib/api-client';
import { summarize, type BoardSummary } from '@/lib/achievement-board';
import { formatNumber, formatWikicoins } from '@/lib/format';
import type { LeaderboardScope } from '@/lib/leaderboard-hints';
import { announceRewardsChanged } from '@/lib/rewards-events';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { QUEST_BONUS_ID } from '@/lib/weekly-quests';

import { claimOrigin, flyCoins } from './coin-flight';
import { PanelLoading } from './page-loading';
import { usePlayer } from './player-provider';
import { RewardBurst } from './reward-burst';
import { RewardsTabs } from './rewards-tabs';
import { useToast } from './toast-provider';
import { useBoard, type Loadable } from './use-board';
import { WikicoinIcon } from './wikicoin-icon';

export type Burst = { key: number; code: string; amount: number } | null;

interface Rewards {
  selfId: string;
  entries: AchievementEntry[] | null;
  /** Null until read, or when the quests cannot be read. */
  board: WeeklyQuestBoard | null;
  loadError: string | null;
  reload: () => Promise<void>;
  summary: BoardSummary<AchievementEntry>;
  claiming: string | null;
  questClaiming: string | null;
  busy: boolean;
  burst: Burst;
  claim: (code: string) => Promise<void>;
  claimQuest: (id: string) => Promise<void>;
  /** The weekly races and guild board, shared by This week and Rankings. */
  week: Loadable<WeeklyLeaderboard> | null;
  scope: LeaderboardScope;
  setScope: (scope: LeaderboardScope) => void;
}

const RewardsContext = createContext<Rewards | null>(null);

export function useRewards(): Rewards {
  const rewards = useContext(RewardsContext);
  if (!rewards) throw new Error('useRewards needs RewardsShell above it.');
  return rewards;
}

/**
 * Mark claimed codes and re-read the wealth bars (Treasury) against the new
 * balance a claim returns, so they move without a reload. A reached goal
 * stays reached even if the balance is lower (the server recorded it).
 */
function afterClaim(
  entries: AchievementEntry[] | null,
  claimed: ReadonlySet<string>,
  coins: number,
): AchievementEntry[] | null {
  if (!entries) return null;
  return entries.map((entry) => {
    const next = claimed.has(entry.code) ? { ...entry, claimed: true } : entry;
    if (next.category !== 'wealth' || next.target === null || next.target <= 0) return next;
    const unlocked = next.unlocked || coins >= next.target;
    return {
      ...next,
      progress: coins,
      percent: unlocked ? 100 : Math.min(100, Math.floor((coins / next.target) * 100)),
      unlocked,
    };
  });
}

/** Quest claims waiting, in the order "Claim all" collects them. */
function readyQuestClaims(board: WeeklyQuestBoard | null): { id: string; coins: number }[] {
  if (!board) return [];
  const claims: { id: string; coins: number }[] = [];
  for (const quest of board.quests) {
    if (quest.done && !quest.claimed) claims.push({ id: quest.id, coins: quest.coins });
  }
  if (board.bonus.ready && !board.bonus.claimed) {
    claims.push({ id: QUEST_BONUS_ID, coins: board.bonus.coins });
  }
  return claims;
}

/** The reward was already paid, or may have been: the page shows an old state. */
function maybePaid(cause: unknown): boolean {
  return cause instanceof ApiError && (cause.status === 0 || cause.status === 409);
}

const loadWeek = () => getWeeklyLeaderboard();

export function RewardsShell({ children }: { children: ReactNode }) {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const { setCoins, refresh: refreshPlayer } = usePlayer();
  const { notify } = useToast();

  const [entries, setEntries] = useState<AchievementEntry[] | null>(null);
  const [board, setBoard] = useState<WeeklyQuestBoard | null>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [questClaiming, setQuestClaiming] = useState<string | null>(null);
  const [isClaimingAll, setIsClaimingAll] = useState(false);
  /** Last reward collected, for the floating "+N" (keyed so it replays). */
  const [burst, setBurst] = useState<Burst>(null);

  const isSignedIn = Boolean(session?.user);
  const busy = claiming !== null || questClaiming !== null || isClaimingAll;

  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isSignedIn) {
      setEntries(null);
      return;
    }
    try {
      const result = await getAchievementProgress();
      setEntries(result.entries);
      setLoadError(null);
    } catch (cause) {
      setLoadError(errorMessage(cause, 'Could not load achievements.'));
    }
  }, [isSignedIn]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadQuests = useCallback(async () => {
    try {
      setBoard(await getWeeklyQuests());
    } catch {
      // The quest panel simply stays hidden; achievements still work.
    }
  }, []);
  useVisiblePolling(loadQuests, 60_000, isSignedIn);

  const summary = useMemo(() => summarize(entries ?? []), [entries]);
  const questClaims = readyQuestClaims(board);
  const readyCount = summary.readyCount + questClaims.length;
  const readyWB = summary.readyWB + questClaims.reduce((sum, claim) => sum + claim.coins, 0);

  function celebrate(code: string, amount: number) {
    setBurst({ key: Date.now(), code, amount });
  }

  async function claim(code: string) {
    if (busy) return;
    setClaiming(code);
    const origin = claimOrigin(`achievement:${code}`);
    try {
      const result = await claimAchievement(code);
      setCoins(result.coins);
      setEntries((current) => afterClaim(current, new Set([code]), result.coins));
      celebrate(code, result.rewardWB);
      flyCoins(origin);
      notify(`+${formatWikicoins(result.rewardWB)} claimed.`, 'success');
      announceRewardsChanged();
    } catch (cause) {
      const message =
        cause instanceof ApiError && cause.status === 409
          ? errorMessage(cause, 'Already claimed or not earned yet.')
          : errorMessage(cause, 'Could not claim the reward.');
      notify(message);
      if (maybePaid(cause)) {
        void load();
        void refreshPlayer();
      }
    } finally {
      setClaiming(null);
    }
  }

  async function claimQuest(id: string) {
    if (busy) return;
    setQuestClaiming(id);
    const origin = claimOrigin(`quest:${id}`);
    try {
      const result = await claimWeeklyQuest(id);
      setCoins(result.balance);
      setEntries((current) => afterClaim(current, new Set(), result.balance));
      flyCoins(origin);
      notify(`+${formatWikicoins(result.coins)} claimed.`, 'success');
      announceRewardsChanged();
      await loadQuests();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not claim that reward.'));
      if (maybePaid(cause)) {
        void loadQuests();
        void refreshPlayer();
      }
    } finally {
      setQuestClaiming(null);
    }
  }

  async function claimAll() {
    if (busy || readyCount === 0) return;
    setIsClaimingAll(true);
    const origin = claimOrigin('all');
    let total = 0;
    let count = 0;
    try {
      if (summary.readyCount > 0) {
        const result = await claimAllAchievements();
        setCoins(result.coins);
        total += result.totalWB;
        count += result.claimed.length;
        if (result.claimed.length > 0) {
          setEntries((current) => afterClaim(current, new Set(result.claimed), result.coins));
        } else {
          await load();
        }
      }
      for (const quest of questClaims) {
        const result = await claimWeeklyQuest(quest.id);
        setCoins(result.balance);
        setEntries((current) => afterClaim(current, new Set(), result.balance));
        total += result.coins;
        count += 1;
      }
      if (questClaims.length > 0) await loadQuests();
      if (count > 0) {
        celebrate('all', total);
        flyCoins(origin);
        notify(
          `+${formatWikicoins(total)} claimed from ${count} reward${count === 1 ? '' : 's'}.`,
          'success',
        );
      }
    } catch (cause) {
      notify(errorMessage(cause, 'Could not claim every reward. Try again.'));
      await Promise.all([load(), loadQuests(), refreshPlayer()]);
    } finally {
      setIsClaimingAll(false);
      announceRewardsChanged();
    }
  }

  const [scope, setScope] = useState<LeaderboardScope>('everyone');
  const week = useBoard(
    loadWeek,
    'Could not load the weekly boards.',
    isSignedIn && pathname !== '/rewards/achievements',
  );

  if (status === 'loading') return <PanelLoading />;

  const selfId = session?.user?.id;
  if (!selfId) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Trophy className="h-10 w-10 text-ink-muted" aria-hidden />
        <h2 className="text-lg font-semibold text-ink">Sign in to see your rewards</h2>
        <Link href={`/login?callbackUrl=${encodeURIComponent(pathname)}`} className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <RewardsContext.Provider
      value={{
        selfId,
        entries,
        board,
        loadError,
        reload: load,
        summary,
        claiming,
        questClaiming,
        busy,
        burst,
        claim,
        claimQuest,
        week,
        scope,
        setScope,
      }}
    >
      <RewardsTabs />
      {/* With the page under it, not before it: arriving first, it would jump. */}
      {pathname === '/rewards/rankings' || (entries === null && !loadError) ? null : (
        <>
          {readyCount > 0 ? (
            <div className="relative flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/40 bg-amber-50 px-4 py-3 dark:bg-amber-400/10">
              <p
                role="status"
                className="flex items-center gap-2 text-sm text-amber-800 dark:text-amber-200"
              >
                <Award className="h-4 w-4" aria-hidden />
                <span>
                  <strong className="font-semibold">
                    {readyCount} reward{readyCount === 1 ? '' : 's'} ready
                  </strong>{' '}
                  worth {formatWikicoins(readyWB)}.
                </span>
              </p>
              <button
                type="button"
                data-claim-origin="all"
                onClick={() => void claimAll()}
                disabled={busy}
                className="btn-primary"
              >
                {isClaimingAll ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <WikicoinIcon />
                )}
                {isClaimingAll ? 'Claiming…' : `Claim all +${formatNumber(readyWB)}`}
              </button>
              {burst?.code === 'all' ? <RewardBurst key={burst.key} amount={burst.amount} /> : null}
            </div>
          ) : burst?.code === 'all' ? (
            <p role="status" className="sr-only">
              All rewards claimed.
            </p>
          ) : null}
        </>
      )}
      <Fragment>{children}</Fragment>
    </RewardsContext.Provider>
  );
}
