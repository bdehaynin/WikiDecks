'use client';

import { useCallback, useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { CircleHelp, Swords, Users, Zap } from 'lucide-react';
import { formatCount } from '@/lib/format';
import { battleRequest, type BattleHub } from '@/lib/wiki-battle-client';
import { listFriends, type FriendView } from '@/lib/api-client';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { ModalShell } from '@/components/modal-shell';
import { BattleGate, LoadingBattle } from '@/components/wiki-battle-shared';
import { useToast } from '@/components/toast-provider';
import { LadderStandingLine } from '@/components/battle-ladder';
import { RecentBattlesPanel } from '@/components/recent-battles';
import { RATED_GAMES_PER_PAIR } from '@/lib/battle-rating';
import { answerLost } from '@/lib/api-client';
import { NEED_CARDS_MESSAGE } from '@/lib/wiki-battle';
import { tacticalQuestionsForRarity } from '@/lib/battles';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';
import { FirstVisitGuide } from '@/components/first-visit-guide';
import { TrendingPanel, useTrendingToday } from './trending-panel';

/** The room's stored phase, in the player's words. */
const PARTY_STATUS: Record<string, string> = {
  lobby: 'Waiting to start',
  question: 'In progress',
  reveal: 'In progress',
  finished: 'Finished',
  cancelled: 'Cancelled',
};

export function WikiBattleHub({ friend = '' }: { friend?: string }) {
  const { status, data: session } = useSession();
  const router = useRouter();
  const { notify } = useToast();
  const trending = useTrendingToday();
  const [hub, setHub] = useState<BattleHub | null>(null);
  const [modal, setModal] = useState<'friends' | 'group' | 'help' | null>(
    friend ? 'friends' : null,
  );
  const [friends, setFriends] = useState<FriendView[]>([]);
  const [search, setSearch] = useState(friend);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [needCards, setNeedCards] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setHub(await battleRequest<BattleHub>('/api/battles'));
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load battles.');
    }
  }, []);
  useVisiblePolling(load, 5000, status === 'authenticated');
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
        if (!cancelled) setFriends(all);
      } catch {
        if (!cancelled) notify('Could not load your friends.');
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
  // The battles waiting for this player come first.
  const live = (
    hub?.battles.filter((b) => !['completed', 'cancelled'].includes(b.status)) ?? []
  ).sort((a, b) => Number(b.yourMove) - Number(a.yourMove));
  const history = hub?.battles.filter((b) => ['completed', 'cancelled'].includes(b.status)) ?? [];
  function rows(battles: BattleHub['battles']) {
    return (
      <ul className="divide-y divide-surface-border">
        {battles.map((b) => (
          <li key={b.id}>
            <Link
              prefetch={false}
              href={`/battle/${b.id}`}
              className="flex flex-wrap items-center gap-3 rounded-lg px-2 py-4 hover:bg-white/5"
            >
              <Swords className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
              <span className="min-w-0 flex-1 items-center gap-3 sm:flex">
                <span className="block min-w-0 flex-1 truncate font-medium text-ink">
                  vs {b.opponent}
                </span>
                <time className="text-xs text-ink-muted" dateTime={b.createdAt}>
                  {new Date(b.createdAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}
                </time>
              </span>
              <span
                className={`shrink-0 rounded-full px-3 py-1 text-xs ${b.status === 'completed' ? (b.winnerId === null ? 'bg-slate-500/15 text-ink-secondary' : b.winnerId === session?.user?.id ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/15 text-red-600 dark:text-red-300') : b.yourMove ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200' : 'bg-blue-500/15 text-blue-700 dark:text-blue-200'}`}
              >
                {b.status === 'pending'
                  ? b.incoming
                    ? 'Challenge received'
                    : 'Awaiting acceptance'
                  : b.status === 'deck_selection'
                    ? b.yourMove
                      ? 'Choose your deck'
                      : 'Waiting for their deck'
                    : b.status === 'active'
                      ? b.yourMove
                        ? 'Your turn'
                        : 'Their turn'
                      : b.status === 'completed'
                        ? b.winnerId === null
                          ? 'Draw'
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
  return (
    <BattleGate>
      <div className="space-y-6">
        <FirstVisitGuide page="battle" />
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold text-ink">Battle</h1>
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
          <div className="mt-5 flex flex-wrap gap-3 max-sm:grid max-sm:grid-cols-2 max-sm:gap-2">
            {quickMatchShown ? (
              <button
                type="button"
                className="btn-primary max-sm:col-span-2"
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
              className="btn-ghost ring-1 ring-surface-border"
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
          {hub?.quickMatch ? (
            <p className="mt-3 text-xs text-ink-muted">
              Quick matches use no challenge. Only your first {hub.challengeQuota.limit} each day
              pay WikiCoins.
            </p>
          ) : null}
          {hub ? (
            <p className="mt-4 text-xs text-ink-muted">
              {hub.challengeQuota.used}/{hub.challengeQuota.limit} challenges sent today · resets at
              midnight UTC
            </p>
          ) : null}
          {hub?.ladder ? <LadderStandingLine standing={hub.ladder} /> : null}
        </div>
        <TrendingPanel trending={trending} />
        {error ? (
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
            {hub.parties.length ? (
              <section className="panel p-5">
                <h2 className="mb-3 font-semibold text-ink">Your groups</h2>
                <div className="flex flex-wrap gap-3">
                  {hub.parties.map((p) => (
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
            <RecentBattlesPanel selfId={session?.user?.id ?? null} />
          </>
        ) : null}
        {modal === 'help' ? (
          <ModalShell title="How battles work" onClose={() => setModal(null)}>
            <ol className="list-decimal space-y-3 pl-5 text-sm text-ink-secondary">
              <li>
                Challenge a friend, or any player from their profile if they accept challenges.
                After acceptance, each player locks a deck of three cards about three different
                articles. Starting HP is the sum of their DEF.
              </li>
              <li>
                Players alternate attacks. Pick an unused card; your opponent answers questions
                about its Wikipedia article, 20 seconds each. Rarer cards ask more:{' '}
                {RARITY_TIERS.map(
                  (tier) => `${RARITY_LABELS[tier]} ${tacticalQuestionsForRarity(tier)}`,
                ).join(', ')}
                . Each card attacks once.
              </li>
              <li>
                Damage = ATK × wrong answers ÷ questions, rounded. A perfect defense blocks all
                damage. A card linked on Wikipedia to another card in the same deck (one article
                links to the other) attacks with +10% ATK.
              </li>
              <li>
                A knockout wins immediately. After six attacks, compare remaining HP percentage,
                then raw HP. An exact tie goes to the last defender.
              </li>
              <li>
                The winner earns 50 WikiCoins; the loser earns 10. A player who forfeits earns
                nothing, and a forfeit before the first attack is answered pays no one. Each move
                has 24 hours: a player who lets the clock run out loses as if they had forfeited,
                and if nobody has attacked yet the battle is a draw with no reward. An invitation
                not accepted within 24 hours is cancelled.
              </li>
              <li>
                Finished battles also count on the monthly ranked ladder: beating a higher-rated
                player gains more rating. The same two players count up to {RATED_GAMES_PER_PAIR}{' '}
                times a month, and a battle forfeited before the first attack is answered is
                unrated.
              </li>
              <li>
                Quick match pairs you at once with a player run by the game. It uses none of your
                daily challenges, so you can play as many as you like. Your first quick matches each
                day, as many as your daily challenges, pay the usual WikiCoins, and a win scores 100
                guild and weekly points instead of 500; later ones are practice, with no WikiCoins
                or points. Quick matches never count on the ladder. WikiDecks includes players run
                by the game, so there is always someone to play or trade with. They accept friend
                requests and battle challenges, accept trade offers that are fair to them, never
                send messages, never appear in rankings, never bid on a lot you bid on, and never
                bid above the fair price.
              </li>
              <li>
                Groups have 3–300 players and up to 15 shared questions, with 15 seconds each.
                Correct answers earn 10 points, 20 if at most half are correct, or 30 if fewer than
                10% are correct. Group battles are just for fun: they pay no WikiCoins and do not
                count in any ranking.
              </li>
            </ol>
          </ModalShell>
        ) : null}
        {modal === 'friends' ? (
          <ModalShell title="Choose an opponent" onClose={() => !busy && setModal(null)}>
            <input
              type="search"
              aria-label="Search friends"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search friends…"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken p-3 text-ink"
            />
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {friends
                .filter((f) => f.username.toLowerCase().includes(search.toLowerCase()))
                .map((f) => (
                  <li
                    key={f.userId}
                    className="flex items-center justify-between gap-3 rounded-lg bg-surface-sunken p-3"
                  >
                    <span translate="no" className="text-ink">
                      {f.username}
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
            {friends.length && hub && hub.challengeQuota.used >= hub.challengeQuota.limit ? (
              <p className="text-center text-xs text-ink-muted">
                {hub.challengeQuota.used}/{hub.challengeQuota.limit} challenges sent today · resets
                at midnight UTC
              </p>
            ) : null}
            {!friends.length ? (
              <p className="text-sm text-ink-muted">
                <Link className="text-blue-700 underline dark:text-blue-300" href="/friends">
                  Find friends
                </Link>
              </p>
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
            {hub ? (
              <p className="text-center text-xs text-ink-muted">
                {hub.partyQuota.used}/{hub.partyQuota.limit} groups created today
              </p>
            ) : null}
            <p className="text-center text-xs text-ink-muted">OR JOIN WITH A CODE</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === 6) router.push(`/battle/group/${code}`);
              }}
              className="flex gap-2"
            >
              <input
                aria-label="Group code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z2-9]/g, ''))}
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
