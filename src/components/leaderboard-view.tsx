'use client';

/**
 * components/leaderboard-view.tsx
 * ---------------------------------------------------------------------------
 * Rankings. Three tabs, each with its own address (`#weekly`, `#fame`,
 * `#ladder`; the old `#week` and `#contest` open Weekly) so Back, reload and
 * shared links keep the tab:
 *
 * - "Weekly": "Your week", then the two weekly races side by side (the
 *   Battle race and the Theme contest), then the guild board.
 * - "Hall of Fame": this season's collection race by default, or all time.
 * - "Battle ladder": this month's ranked Wiki Battle ratings.
 *
 * Each tab loads on demand with its own request and is kept once loaded, so
 * switching back is instant. An Everyone / Friends switch narrows every board
 * to the viewer and their friends, keeping global ranks.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';

import { useSession } from 'next-auth/react';
import { Loader2 } from 'lucide-react';

import {
  errorMessage,
  getHallOfFame,
  getLadderBoard,
  getWeeklyLeaderboard,
  type HallOfFameResponse,
  type LadderResponse,
  type WeeklyLeaderboard,
} from '@/lib/api-client';
import {
  LEADERBOARD_TABS,
  tabFromHash,
  type LeaderboardScope,
  type LeaderboardTab,
} from '@/lib/leaderboard-hints';
import { useVisiblePolling } from '@/lib/use-visible-polling';

import { BattleLadderBoard } from './battle-ladder';
import { FameTab, type FamePeriod } from './leaderboard-fame';
import { WeeklyTab } from './leaderboard-weekly';
import { LoadError } from './load-error';
import { RecentBattlesPanel } from './recent-battles';
import { useKeptPlace } from './use-kept-place';

const PANEL_ID = 'leaderboard-panel';
const tabId = (value: LeaderboardTab) => `leaderboard-tab-${value}`;

type Loadable<T> =
  | { status: 'loading' }
  | { status: 'ok'; data: T }
  | { status: 'error'; error: string; retry: () => void };

/** A board on screen is read again this often, and on return to a page left open. */
const REFRESH_MS = 5 * 60_000;
/** Going back and forth between tabs does not read a board newer than this again. */
const FRESH_MS = 60_000;

/**
 * Load a board the first time it is shown, then keep it up to date while it is on screen: a page
 * left open past midnight must not show last week. A failure can be tried again.
 */
function useOnDemand<T>(load: () => Promise<T>, fallbackError: string, active: boolean) {
  const [state, setState] = useState<Loadable<T> | null>(null);
  const started = useRef(false);
  const readAt = useRef(0);
  const run = useCallback(() => {
    setState({ status: 'loading' });
    void load()
      .then((data) => {
        readAt.current = Date.now();
        setState({ status: 'ok', data });
      })
      .catch((cause: unknown) =>
        setState({ status: 'error', error: errorMessage(cause, fallbackError), retry: run }),
      );
  }, [load, fallbackError]);
  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    run();
  }, [active, run]);
  // The old board stays on screen while the new one loads, and when it cannot.
  const refresh = useCallback(async () => {
    if (readAt.current === 0 || Date.now() - readAt.current < FRESH_MS) return;
    const data = await load();
    readAt.current = Date.now();
    setState({ status: 'ok', data });
  }, [load]);
  useVisiblePolling(refresh, REFRESH_MS, active);
  return state;
}

export function LeaderboardView() {
  const { data: session, status } = useSession();
  const [tab, setTab] = useState<LeaderboardTab | null>(null);
  const { kept, keep } = useKeptPlace<LeaderboardScope>('leaderboard');
  const [scope, setScope] = useState<LeaderboardScope>(kept ?? 'everyone');
  useEffect(() => keep(scope), [keep, scope]);
  const [period, setPeriod] = useState<FamePeriod>('season');
  const [jumpToContest, setJumpToContest] = useState(false);
  const tabRefs = useRef(new Map<LeaderboardTab, HTMLButtonElement>());

  const selfId = session?.user?.id ?? null;
  const signedOut = status === 'unauthenticated';
  const shown: LeaderboardTab = tab ?? 'weekly';

  // The address names the tab; Back and Forward move between tabs.
  useEffect(() => {
    const fromAddress = () => {
      setTab(tabFromHash(window.location.hash));
      if (window.location.hash === '#contest') setJumpToContest(true);
    };
    fromAddress();
    window.addEventListener('popstate', fromAddress);
    window.addEventListener('hashchange', fromAddress);
    return () => {
      window.removeEventListener('popstate', fromAddress);
      window.removeEventListener('hashchange', fromAddress);
    };
  }, []);

  const loadWeekly = useCallback(() => getWeeklyLeaderboard(), []);
  const loadSeason = useCallback(() => getHallOfFame('season'), []);
  const loadAllTime = useCallback(() => getHallOfFame('all'), []);
  const loadLadder = useCallback(() => getLadderBoard(), []);
  const weekly = useOnDemand<WeeklyLeaderboard>(
    loadWeekly,
    'Could not load the weekly boards.',
    shown === 'weekly',
  );
  const season = useOnDemand<HallOfFameResponse>(
    loadSeason,
    'Could not load the Hall of Fame.',
    shown === 'fame' && period === 'season',
  );
  const allTime = useOnDemand<HallOfFameResponse>(
    loadAllTime,
    'Could not load the Hall of Fame.',
    shown === 'fame' && period === 'all',
  );
  const ladder = useOnDemand<LadderResponse>(
    loadLadder,
    'Could not load the battle ladder.',
    shown === 'ladder',
  );

  // Every response carries the same friend list; use whichever arrived.
  const loadedFriends: Array<Loadable<{ friendIds: string[] }> | null> = [
    weekly,
    season,
    allTime,
    ladder,
  ];
  const firstLoaded = loadedFriends.find((entry) => entry?.status === 'ok');
  const friendKey = firstLoaded?.status === 'ok' ? firstLoaded.data.friendIds.join(',') : '';
  const friendIds = useMemo<ReadonlySet<string>>(
    () => new Set(friendKey ? friendKey.split(',') : []),
    [friendKey],
  );

  // An old `#contest` link lands on the contest, once it has loaded.
  useEffect(() => {
    if (!jumpToContest || weekly?.status !== 'ok') return;
    setJumpToContest(false);
    document.getElementById('contest')?.scrollIntoView?.({ block: 'start' });
  }, [jumpToContest, weekly]);

  const select = (value: LeaderboardTab, focus = false) => {
    if (value !== shown) window.history.pushState(null, '', `#${value}`);
    setTab(value);
    if (focus) tabRefs.current.get(value)?.focus();
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = LEADERBOARD_TABS.findIndex(([value]) => value === shown);
    const last = LEADERBOARD_TABS.length - 1;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    if (event.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = last;
    if (next === null) return;
    event.preventDefault();
    const target = LEADERBOARD_TABS.at(next);
    if (target) select(target[0], true);
  };

  const fame = period === 'season' ? season : allTime;
  const seasonLabel =
    season?.status === 'ok'
      ? season.data.fame.seasonLabel
      : allTime?.status === 'ok'
        ? allTime.data.fame.seasonLabel
        : null;

  return (
    <div className="space-y-4">
      {signedOut ? <VisitorBanner /> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Leaderboard"
          className="scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
        >
          {LEADERBOARD_TABS.map(([value, label]) => {
            const selected = shown === value;
            return (
              <button
                key={value}
                ref={(node) => {
                  if (node) tabRefs.current.set(value, node);
                  else tabRefs.current.delete(value);
                }}
                id={tabId(value)}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={PANEL_ID}
                tabIndex={selected ? 0 : -1}
                onClick={() => select(value)}
                onKeyDown={onTabKey}
                className={selected ? 'btn-primary shrink-0' : 'btn-ghost shrink-0'}
              >
                {label}
              </button>
            );
          })}
        </div>
        {selfId ? <ScopeSwitch scope={scope} onScope={setScope} /> : null}
      </div>

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={tabId(shown)}>
        {shown === 'weekly' ? (
          <Loaded state={weekly} label="Loading the weekly boards">
            {(data) => (
              <WeeklyTab data={data} selfId={selfId} scope={scope} friendIds={friendIds} />
            )}
          </Loaded>
        ) : shown === 'fame' ? (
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
        ) : (
          <div className="space-y-6">
            <Loaded state={ladder} label="Loading the battle ladder">
              {(data) => (
                <BattleLadderBoard
                  ladder={data.ladder}
                  selfId={selfId}
                  scope={scope}
                  friendIds={friendIds}
                />
              )}
            </Loaded>
            <RecentBattlesPanel selfId={selfId} />
          </div>
        )}
      </div>
    </div>
  );
}

function Loaded<T>({
  state,
  label,
  children,
}: {
  state: Loadable<T> | null;
  label: string;
  children: (data: T) => ReactNode;
}) {
  if (state?.status === 'ok') return <>{children(state.data)}</>;
  if (state?.status === 'error') {
    return <LoadError message={state.error} onRetry={state.retry} />;
  }
  return (
    <div className="panel flex h-48 items-center justify-center" aria-busy="true">
      <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
      <span className="sr-only">{label}</span>
    </div>
  );
}

function ScopeSwitch({
  scope,
  onScope,
}: {
  scope: LeaderboardScope;
  onScope: (scope: LeaderboardScope) => void;
}) {
  const options: Array<[LeaderboardScope, string]> = [
    ['everyone', 'Everyone'],
    ['friends', 'Friends'],
  ];
  return (
    <div
      role="group"
      aria-label="Show players"
      className="inline-flex rounded-lg bg-surface-sunken p-1 ring-1 ring-inset ring-surface-border"
    >
      {options.map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={scope === value}
          onClick={() => onScope(value)}
          className={
            scope === value
              ? 'rounded-md bg-surface px-3 py-1.5 text-xs font-semibold text-ink shadow-sm'
              : 'rounded-md px-3 py-1.5 text-xs font-medium text-ink-muted hover:text-ink'
          }
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function VisitorBanner() {
  return (
    <section
      aria-label="Join the rankings"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gradient-to-br from-amber-400/15 via-transparent to-blue-500/10 p-4 ring-1 ring-inset ring-amber-400/30"
    >
      <p className="text-sm text-ink-secondary">
        Sign up free to compete for weekly WikiCoins and prize cards.
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href="/register" className="btn-primary">
          Sign up to compete
        </Link>
        <Link href="/login?callbackUrl=/leaderboard" className="btn-ghost">
          Sign in
        </Link>
      </div>
    </section>
  );
}
