'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { CircleHelp, Loader2, Search, Swords, Trophy, Users, Zap } from 'lucide-react';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { formatClock, formatCount, nextUtcDay } from '@/lib/format';
import { formatTimeLeft } from '@/lib/leaderboard-hints';
import { serverNow } from '@/lib/server-clock';
import { groupCodeTyped } from '@/lib/chat-card';
import { BATTLES_PATH, battleRequest, type BattleHub } from '@/lib/wiki-battle-client';
import { listFriends, type FriendView } from '@/lib/api-client';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { NoFriendMatches, NoFriendsYet } from '@/components/player-picker-modal';
import { UserAvatar } from '@/components/user-avatar';
import { LoadError } from '@/components/load-error';
import { ModalShell } from '@/components/modal-shell';
import { BattleGate, LoadingBattle } from '@/components/wiki-battle-shared';
import { useToast } from '@/components/toast-provider';
import { LadderStandingLine } from '@/components/battle-ladder';
import { RecentBattlesPanel } from '@/components/recent-battles';
import { BattleRules } from '@/components/battle-rules';
import { answerLost } from '@/lib/api-client';
import { NEED_CARDS_MESSAGE } from '@/lib/wiki-battle';
import { FirstSteps } from '@/components/first-steps-list';
import { TrendingPanel, useTrendingToday } from './trending-panel';

/** Turns last a day, and a phone gets a push at once: the list has no need to hurry. */
const HUB_POLL_MS = 15_000;

/** The room's stored phase, in the player's words. */
const PARTY_STATUS: Record<string, string> = {
  lobby: 'Waiting to start',
  question: 'In progress',
  reveal: 'In progress',
  finished: 'Finished',
  cancelled: 'Cancelled',
};

/** Who came first, in the history of group battles. */
function groupWinner(result: NonNullable<BattleHub['parties'][number]['result']>) {
  if (!result.winner) return 'Nobody scored';
  if (result.winners > 1) return `${formatCount(result.winners, 'player')} tied for first`;
  return result.rank === 1 ? 'You won' : `${result.winner} won`;
}

/** Group battles already played: who won and the player's own place, like the 1v1 history. */
function PastGroups({ groups }: { groups: BattleHub['parties'] }) {
  return (
    <ul className="-mx-2 -mb-2 divide-y divide-surface-border">
      {groups.map(({ code, status, players, createdAt, result }) => {
        const won = Boolean(result?.winner) && result?.rank === 1;
        return (
          <li key={code}>
            <Link
              prefetch={false}
              href={`/battle/group/${code}`}
              className="flex flex-wrap items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-surface-sunken"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-sunken text-ink-muted">
                {won ? (
                  <Trophy className="h-4 w-4 text-amber-600 dark:text-amber-300" aria-hidden />
                ) : (
                  <Users className="h-4 w-4" aria-hidden />
                )}
              </span>
              <span className="min-w-0 flex-1 items-center gap-3 sm:flex">
                <span className="block min-w-0 flex-1 truncate font-medium text-ink">
                  {result ? groupWinner(result) : 'Group battle'}
                  <span className="font-normal text-ink-secondary">
                    {' '}
                    · {formatCount(players, 'player')}
                  </span>
                </span>
                <time className="text-xs text-ink-muted" dateTime={createdAt}>
                  {new Date(createdAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}
                </time>
              </span>
              <span
                className={`shrink-0 rounded-full px-3 py-1 text-xs ${won ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-slate-500/15 text-ink-secondary'}`}
              >
                {status === 'cancelled' || !result
                  ? PARTY_STATUS[status]
                  : won
                    ? 'Victory'
                    : result.winner && result.rank
                      ? `#${result.rank} of ${players}`
                      : 'Finished'}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function WikiBattleHub({ friend = '' }: { friend?: string }) {
  const { status, data: session } = useSession();
  const router = useRouter();
  const { notify } = useToast();
  const trending = useTrendingToday();
  // As last seen while it is read again: a page the player comes back to does not start empty.
  const playerId = session?.user?.id;
  const [hub, setHub] = useState<BattleHub | null>(() => lastAnswer('battles', playerId));
  useEffect(() => {
    if (hub) keepAnswer('battles', playerId, hub);
  }, [hub, playerId]);
  const [modal, setModal] = useState<'friends' | 'group' | 'help' | null>(
    friend ? 'friends' : null,
  );
  const [friends, setFriends] = useState<FriendView[]>([]);
  const [friendsRead, setFriendsRead] = useState(false);
  const [search, setSearch] = useState(friend);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [needCards, setNeedCards] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setHub(await battleRequest<BattleHub>(BATTLES_PATH));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load battles.');
    }
  }, []);
  useVisiblePolling(load, HUB_POLL_MS, status === 'authenticated');
  useEffect(() => {
    if (modal !== 'friends' || status !== 'authenticated') return;
    let cancelled = false;
    async function loadFriends() {
      try {
        let cursor: string | undefined;
        const all: FriendView[] = [];
        do {
          const result = await listFriends(cursor ? { friends: cursor } : {});
          all.push(...result.friends);
          cursor = result.nextCursors.friends ?? undefined;
        } while (cursor && !cancelled);
        if (cancelled) return;
        setFriends(all);
        setFriendsRead(true);
      } catch {
        if (cancelled) return;
        setFriendsRead(true);
        notify('Could not load your friends.');
      }
    }
    void loadFriends();
    return () => {
      cancelled = true;
    };
  }, [modal, notify, status]);

  /** No answer came back, but the battle may exist: show the list instead of starting a second one. */
  async function showRunning() {
    setModal(null);
    await load();
    notify('The connection was lost. If your battle started, it is in the list below.');
  }

  // Leaving while the battle is being made must not pull the player back.
  const hereRef = useRef(false);
  useEffect(() => {
    hereRef.current = true;
    return () => {
      hereRef.current = false;
    };
  }, []);
  function enter(path: string) {
    if (hereRef.current) router.push(path);
    else notify('Your battle is ready on the Battle page.', 'success');
  }

  async function quickMatch() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await battleRequest<{ id: string }>('/api/battles/quick', {}, 'POST');
      enter(`/battle/${result.id}`);
    } catch (cause) {
      if (cause instanceof Error && cause.message === NEED_CARDS_MESSAGE) setNeedCards(true);
      else if (answerLost(cause)) await showRunning();
      else notify(cause instanceof Error ? cause.message : 'Could not start a quick match.');
    } finally {
      setBusy(false);
    }
  }

  async function create(opponentId?: string) {
    if (busy) return;
    setBusy(true);
    try {
      if (opponentId) {
        const result = await battleRequest<{ id: string }>('/api/battles', { opponentId }, 'POST');
        enter(`/battle/${result.id}`);
      } else {
        const result = await battleRequest<{ code: string }>('/api/parties', {}, 'POST');
        enter(`/battle/group/${result.code}`);
      }
    } catch (cause) {
      if (cause instanceof Error && cause.message === NEED_CARDS_MESSAGE) {
        setModal(null);
        setNeedCards(true);
      } else if (answerLost(cause)) await showRunning();
      else notify(cause instanceof Error ? cause.message : 'Could not create battle.');
    } finally {
      setBusy(false);
    }
  }
  // The battles waiting for this player come first, the one about to run out on top.
  const live = (
    hub?.battles.filter((b) => !['completed', 'cancelled'].includes(b.status)) ?? []
  ).sort(
    (a, b) =>
      Number(b.yourMove) - Number(a.yourMove) ||
      (a.expiresAt ?? '').localeCompare(b.expiresAt ?? ''),
  );
  const groups = hub?.parties.filter((p) => !['finished', 'cancelled'].includes(p.status)) ?? [];
  const pastGroups = hub?.parties.filter((p) => !groups.includes(p)) ?? [];
  const history = hub?.battles.filter((b) => ['completed', 'cancelled'].includes(b.status)) ?? [];
  function groupLinks(parties: BattleHub['parties']) {
    return (
      <div className="flex flex-wrap gap-3">
        {parties.map((p) => (
          <Link
            key={p.code}
            prefetch={false}
            href={`/battle/group/${p.code}`}
            className="btn-ghost ring-1 ring-surface-border"
          >
            <span className="font-mono tracking-widest">{p.code}</span>
            <span className="text-xs text-ink-secondary">
              {formatCount(p.players, 'player')} · {PARTY_STATUS[p.status] ?? p.status}
            </span>
          </Link>
        ))}
      </div>
    );
  }
  function rows(battles: BattleHub['battles']) {
    return (
      <ul className="-mx-2 -mb-2 divide-y divide-surface-border">
        {battles.map((b) => (
          <li key={b.id}>
            <Link
              prefetch={false}
              href={`/battle/${b.id}`}
              className="flex flex-wrap items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-surface-sunken"
            >
              {/* The opponent's face in the history too: a list of names alone reads like a log. */}
              <UserAvatar username={b.opponent} avatarCard={b.opponentPhoto} size={36} />
              <span className="min-w-0 flex-1 items-center gap-3 sm:flex">
                <span className="block min-w-0 flex-1 truncate font-medium text-ink">
                  vs {b.opponent}
                </span>
                {b.expiresAt ? (
                  <time className="text-xs text-ink-muted" dateTime={b.expiresAt}>
                    {formatTimeLeft(new Date(b.expiresAt).getTime() - serverNow())} left
                  </time>
                ) : (
                  <time className="text-xs text-ink-muted" dateTime={b.createdAt}>
                    {new Date(b.createdAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}
                  </time>
                )}
              </span>
              <span
                className={`shrink-0 rounded-full px-3 py-1 text-xs ${b.status === 'completed' ? (b.winnerId === null ? 'bg-slate-500/15 text-ink-secondary' : b.winnerId === session?.user?.id ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/15 text-red-600 dark:text-red-300') : b.yourMove ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200' : 'bg-blue-500/15 text-blue-700 dark:text-blue-200'}`}
              >
                {b.status === 'pending'
                  ? b.incoming
                    ? 'New challenge'
                    : 'Invite sent'
                  : b.status === 'deck_selection'
                    ? b.yourMove
                      ? 'Choose deck'
                      : 'Their turn'
                    : b.status === 'active'
                      ? b.yourMove
                        ? 'Your turn'
                        : 'Their turn'
                      : b.status === 'completed'
                        ? b.winnerId === null
                          ? b.counted
                            ? 'Draw'
                            : 'Draw · not counted'
                          : b.winnerId === session?.user?.id
                            ? 'Victory'
                            : 'Defeat'
                        : 'Cancelled'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }
  // Keeps its place while the page loads: appearing later, it pushed "Challenge a friend" down and
  // took the tap meant for it.
  const quickMatchShown = hub ? Boolean(hub.quickMatch) : !error;
  const matching = friends.filter((f) =>
    f.username.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <BattleGate>
      <div className="space-y-6">
        <FirstSteps page="battle" />
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-ink">Battle</h1>
          <span className="rounded border border-blue-400/30 px-2 py-0.5 text-[10px] tracking-widest text-blue-700 dark:text-blue-300">
            BETA
          </span>
          <button
            type="button"
            className="btn-ghost ml-auto text-sm"
            onClick={() => setModal('help')}
          >
            <CircleHelp className="h-4 w-4" aria-hidden />
            How it works
          </button>
        </header>
        <div className="panel bg-gradient-to-br from-blue-500/10 to-transparent p-6">
          <p className="mb-2 text-xs uppercase tracking-widest text-blue-700 dark:text-blue-300">
            Knowledge is your defense
          </p>
          <h2 className="text-xl font-semibold text-ink">Your cards. Your knowledge. Your move.</h2>
          {/* On phones two share a line, or one each where the player set large text. */}
          <div className="mt-5 flex flex-wrap gap-3 max-sm:grid max-sm:grid-cols-[repeat(auto-fit,minmax(max(7rem,calc(50%-0.25rem)),1fr))] max-sm:gap-2">
            {quickMatchShown ? (
              <button
                type="button"
                className="btn-primary max-sm:col-span-full"
                disabled={busy || !hub}
                onClick={() => void quickMatch()}
                data-guide-target="quick-match"
              >
                <Zap className="h-4 w-4" aria-hidden />
                Quick match
              </button>
            ) : null}
            <button
              type="button"
              className={quickMatchShown ? 'btn-ghost ring-1 ring-surface-border' : 'btn-primary'}
              onClick={() => setModal('friends')}
            >
              <Swords className="h-4 w-4" aria-hidden />
              <span>
                Challenge<span className="max-sm:sr-only"> a friend</span>
              </span>
            </button>
            <button
              type="button"
              className="btn-ghost whitespace-nowrap ring-1 ring-surface-border max-sm:px-2"
              onClick={() => setModal('group')}
            >
              <Users className="h-4 w-4" aria-hidden />
              Group battle
            </button>
          </div>
          {needCards ? (
            <div
              role="status"
              className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-amber-500/10 p-4 text-sm text-amber-800 ring-1 ring-inset ring-amber-500/30 dark:text-amber-200"
            >
              <p className="min-w-0 flex-1 basis-56">
                A battle deck needs three free cards about three different articles. Open a pack to
                get more.
              </p>
              <Link href="/pack" className="btn-primary">
                Open a pack
              </Link>
            </div>
          ) : null}
          {hub?.quickMatch && hub.challengeQuota.paidQuickMatches ? (
            <p className="mt-3 text-xs text-ink-muted">
              Play as many quick matches as you like. The first{' '}
              {hub.challengeQuota.paidQuickMatches} each day pay WikiCoins.
            </p>
          ) : null}
          {hub && hub.challengeQuota.used > 0 ? (
            <p className="mt-2 text-xs text-ink-muted">
              {hub.challengeQuota.used}/{hub.challengeQuota.limit} friend challenges sent today ·
              resets at {formatClock(nextUtcDay())}
            </p>
          ) : null}
          {hub?.ladder ? <LadderStandingLine standing={hub.ladder} /> : null}
        </div>
        <TrendingPanel trending={trending} />
        {error && !hub ? (
          <LoadError message={error} onRetry={load} />
        ) : error ? (
          <p role="alert" className="text-red-600 dark:text-red-300">
            {error}{' '}
            <button type="button" className="underline" onClick={() => void load()}>
              Retry
            </button>
          </p>
        ) : null}
        {!hub && !error ? <LoadingBattle /> : null}
        {hub ? (
          <>
            {live.length ? (
              <section className="panel p-5">
                <h2 className="text-lg font-semibold text-ink">Live battles</h2>
                {rows(live)}
              </section>
            ) : null}
            {groups.length ? (
              <section className="panel p-5">
                <h2 className="mb-3 text-lg font-semibold text-ink">Your groups</h2>
                {groupLinks(groups)}
              </section>
            ) : null}
            {history.length ? (
              <section className="panel p-5">
                <h2 className="text-lg font-semibold text-ink">
                  {hub.battles.length >= 100 ? 'Battle history (latest 100)' : 'Battle history'}
                </h2>
                {rows(history)}
              </section>
            ) : null}
            {pastGroups.length ? (
              <section className="panel p-5">
                <h2 className="text-lg font-semibold text-ink">Past group battles</h2>
                <PastGroups groups={pastGroups} />
              </section>
            ) : null}
            <RecentBattlesPanel selfId={session?.user?.id ?? null} />
          </>
        ) : null}
        {modal === 'help' ? (
          <ModalShell title="How battles work" onClose={() => setModal(null)}>
            <BattleRules quickMatch={quickMatchShown} />
          </ModalShell>
        ) : null}
        {modal === 'friends' ? (
          <ModalShell title="Choose an opponent" onClose={() => !busy && setModal(null)}>
            {friends.length ? (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  aria-hidden
                />
                <input
                  type="search"
                  aria-label="Search friends"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search friends…"
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken p-3 pl-9 text-ink"
                />
              </div>
            ) : null}
            <ul className="max-h-80 space-y-2 overflow-y-auto empty:hidden">
              {matching
                // Friends who can answer now come first.
                .sort((a, b) => Number(b.online) - Number(a.online))
                .map((f) => (
                  <li
                    key={f.userId}
                    className="flex items-center justify-between gap-3 rounded-lg bg-surface-sunken p-3"
                  >
                    <UserAvatar
                      username={f.username}
                      src={f.avatar}
                      avatarCard={f.avatarCard}
                      size={36}
                      textClassName="text-sm"
                    />
                    <span className="min-w-0 flex-1">
                      <span translate="no" className="block truncate text-ink">
                        {f.username}
                      </span>
                      {f.online ? (
                        <span className="block text-xs text-green-700 dark:text-green-300">
                          Online
                        </span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      disabled={busy || !hub || hub.challengeQuota.used >= hub.challengeQuota.limit}
                      className="btn-primary text-xs"
                      onClick={() => void create(f.userId)}
                    >
                      Challenge
                    </button>
                  </li>
                ))}
            </ul>
            {friends.length && !matching.length ? <NoFriendMatches /> : null}
            {friends.length && hub && hub.challengeQuota.used >= hub.challengeQuota.limit ? (
              <p className="text-center text-xs text-ink-muted">
                {hub.challengeQuota.used}/{hub.challengeQuota.limit} challenges sent today · resets
                at {formatClock(nextUtcDay())}
              </p>
            ) : null}
            {!friends.length && !friendsRead ? (
              <p role="status" className="flex justify-center py-6 text-ink-muted">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                <span className="sr-only">Loading friends</span>
              </p>
            ) : !friends.length ? (
              <NoFriendsYet />
            ) : null}
          </ModalShell>
        ) : null}
        {modal === 'group' ? (
          <ModalShell title="Group battle" onClose={() => !busy && setModal(null)}>
            <p className="text-sm text-ink-muted">3–300 players</p>
            <button
              type="button"
              className="btn-primary w-full"
              disabled={busy || !hub || hub.partyQuota.used >= hub.partyQuota.limit}
              onClick={() => void create()}
            >
              Create a group
            </button>
            {hub && hub.partyQuota.used > 0 ? (
              <p className="text-center text-xs text-ink-muted">
                {hub.partyQuota.used}/{hub.partyQuota.limit} groups created today
              </p>
            ) : null}
            <p className="text-center text-xs text-ink-muted">or join with a code</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === 6) router.push(`/battle/group/${code}`);
              }}
              className="flex gap-2"
            >
              <input
                aria-label="Group code"
                // No maximum length: it would cut a pasted invitation before it is read.
                value={code}
                onChange={(e) => setCode(groupCodeTyped(e.target.value))}
                placeholder="ABC234"
                className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken p-3 font-mono tracking-[0.3em] text-ink"
              />
              <button className="btn-primary" disabled={code.length !== 6}>
                Join
              </button>
            </form>
          </ModalShell>
        ) : null}
      </div>
    </BattleGate>
  );
}

/**
 * The hub as its address asks (`?friend=<name>`).
 * Read in the browser, so the page is built once and answered from the network edge near the
 * player. Needs a <Suspense> above it, whose fallback is this view's own loading outline.
 */
export function BattleFromAddress() {
  return <WikiBattleHub friend={useSearchParams().get('friend') ?? ''} />;
}
