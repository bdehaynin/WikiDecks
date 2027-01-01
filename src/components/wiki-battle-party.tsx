'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Copy,
  Crown,
  Flame,
  Lightbulb,
  Mountain,
  QrCode,
  Share2,
  Trophy,
  Swords,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { playPartyAgain, readParty, updateParty } from '@/lib/wiki-battle-client';
import { EmptyState } from '@/components/empty-state';
import { LoadError } from '@/components/load-error';
import {
  BattleCardFace,
  LoadingBattle,
  QuizOptions,
  useBattleResource,
} from '@/components/wiki-battle-shared';
import { deckUnavailableReason } from '@/components/battle-deck';
import { OwnedCardPicker } from '@/components/owned-card-picker';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { PlayerPickerModal } from '@/components/player-picker-modal';
import { useToast } from '@/components/toast-provider';
import { UserAvatar } from '@/components/user-avatar';
import { partyMovesOnIn, PARTY_LENGTHS, PARTY_REACTIONS, type PartyView } from '@/lib/wiki-battle';
import { FactExplanation, PartyRecap } from '@/components/battle-fact';
import { formatCount } from '@/lib/format';
import { partyResult, partyShareText } from '@/lib/party-result';
import { cn } from '@/lib/cn';
import { matchesBlockedWords } from '@/lib/content-preferences';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import {
  errorMessage,
  getMyGuild,
  postGuildMessage,
  sendDirectMessage,
  type MyGuild,
} from '@/lib/api-client';
import { buildPartyLink } from '@/lib/chat-card';
import { copyTextToClipboard, shareLink, touchShareSheet } from '@/lib/share';
import { AddFriendButton } from '@/components/add-friend-button';
import { useBefriend } from '@/components/use-befriend';
import { moveWithArrows } from '@/components/keyboard-groups';
import { useQuestionInView } from '@/components/use-question-in-view';
import { usePartySounds } from '@/components/use-battle-sounds';
import { useKeepAwake } from '@/components/use-keep-awake';
import { PartyGuestForm } from '@/components/party-guest-form';
import { guestOwnName, isPartyGuestId } from '@/lib/party-guest';
import { GUEST_PACK_PATH } from '@/lib/guest-pack';
import { useStartCall } from './use-start-call';

const QrWindow = dynamic(() => import('./qr-window').then((mod) => mod.QrWindow), { ssr: false });

/**
 * Friends wait here for the host without touching the screen: polling slows
 * down much later than on other pages, or they would miss the first question.
 */
const LOBBY_WAIT_MS = 20 * 60_000;

/** How long a finished game keeps looking for the next one its players open. */
const NEXT_GAME_WAIT_MS = 3 * 60_000;

/** More players than a circle of friends: a streamer's viewers, say. */
const CROWD = 30;

/** Gold, silver and bronze. */
const MEDAL_TEXT: Record<number, string> = {
  1: 'text-amber-600 dark:text-amber-300',
  2: 'text-slate-500 dark:text-slate-300',
  3: 'text-orange-700 dark:text-orange-400',
};

export function WikiBattleParty({ code }: { code: string }) {
  const { data: session, status } = useSession();
  const { notify } = useToast();
  const router = useRouter();
  const [live, setLive] = useState(true);
  const [picker, setPicker] = useState(false);
  const [inviting, setInviting] = useState(false);
  /** The host's choice, or null for what the group last played. */
  const [length, setLength] = useState<number | null>(null);
  const [invited, setInvited] = useState<Record<string, string>>({});
  const [scanning, setScanning] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; username: string } | null>(null);
  const [guildTold, setGuildTold] = useState(false);
  const [pace, setPace] = useState(2000);
  const [opening, setOpening] = useState(false);
  const endedAt = useRef<number | null>(null);
  const read = useCallback(async () => {
    const view = await readParty(code);
    if (view.phase === 'finished') {
      endedAt.current ??= Date.now();
      setPace(5000);
    } else {
      // Between two moments that matter, a crowd only waits for the count of answers.
      const playing = view.phase === 'question' || view.phase === 'reveal';
      setPace(playing && view.players.length > CROWD ? 4000 : 2000);
    }
    const over = endedAt.current !== null && Date.now() - endedAt.current > NEXT_GAME_WAIT_MS;
    if (view.phase === 'cancelled' || view.next || view.removed || over) setLive(false);
    return view;
  }, [code]);
  const { view, busy, error, missing, act, load } = useBattleResource(
    read,
    live,
    status !== 'loading',
    pace,
    LOBBY_WAIT_MS,
  );
  // Asks again right when the question closes or the next one opens: everybody sees it at the
  // same time, with the whole of their time to answer. A crowd spreads over one second.
  useEffect(() => {
    const wait = view && partyMovesOnIn(view);
    if (wait === null) return;
    const spread = Math.random() * (view!.players.length > CROWD ? 1000 : 200);
    const timer = setTimeout(
      () => {
        if (document.visibilityState !== 'hidden') void load();
      },
      wait + 100 + spread,
    );
    return () => clearTimeout(timer);
  }, [view, load]);
  // Came with the link, without an account.
  const guest = status === 'unauthenticated';
  const userId = session?.user?.id ?? view?.you ?? '';
  usePartySounds(view, userId);
  const me = view?.players.find((p) => p.id === userId);
  const waiting = view?.phase === 'lobby';
  const playing = live && (view?.phase === 'question' || view?.phase === 'reveal');
  useKeepAwake(me && waiting ? 'lobby' : playing ? 'game' : null, LOBBY_WAIT_MS);
  useStartCall(Boolean(me && waiting), playing, load, LOBBY_WAIT_MS);
  const isHost = view?.hostId === userId;
  const mutate = (input: Parameters<typeof updateParty>[1]) => act(() => updateParty(code, input));
  /** Just for fun: one that gets lost says nothing, and nothing waits for it. */
  async function react(index: number, reaction: number) {
    await updateParty(code, { action: 'react', index, reaction }).catch(() => undefined);
    await load();
  }
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      notify('Group code copied.', 'success');
    } catch {
      notify(`Group code: ${code}`);
    }
  }
  async function shareInvite() {
    const outcome = await shareLink({
      title: 'Group battle on WikiDecks',
      text: 'Join my group battle on WikiDecks',
      url: buildPartyLink(window.location.origin, code),
    });
    if (outcome === 'copied') notify('Invite link copied.', 'success');
    if (outcome === 'failed') notify(`Group code: ${code}`);
  }
  /** The link opens the front page, where a friend finds a free pack: this game is over. */
  async function shareResult({ ranking, recap }: PartyView) {
    const text = partyShareText(
      ranking,
      userId,
      recap.map((question) => question.knew),
    );
    const outcome = await shareLink(
      { title: 'Group battle on WikiDecks', text, url: window.location.origin },
      touchShareSheet(),
      (url) => copyTextToClipboard(`${text}\n${url}`),
    );
    if (outcome === 'copied') notify('Result copied. Paste it to your friends.', 'success');
    if (outcome === 'failed') notify('Could not share it from this browser.');
  }
  /** The invitation is a message: it rings their devices and waits in the conversation. */
  async function inviteFriend(friend: { id: string; username: string }) {
    setInvited((known) => ({ ...known, [friend.id]: 'Invited' }));
    try {
      await sendDirectMessage(friend.id, buildPartyLink(window.location.origin, code));
    } catch (cause) {
      setInvited(({ [friend.id]: _, ...others }) => others);
      notify(errorMessage(cause, `Could not invite ${friend.username}.`));
    }
  }
  async function playAgain() {
    setOpening(true);
    try {
      const next = await playPartyAgain(code);
      router.push(`/battle/group/${next.code}`);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : 'Could not open the next game.');
      setOpening(false);
    }
  }
  /** For who came too late for this game, and for guests, who cannot open one. */
  async function joinNext(next: string) {
    setOpening(true);
    try {
      // A guest who did not play this one gives a name over there.
      if (!guest) await updateParty(next, { action: 'join' });
      else if (me) await updateParty(next, { action: 'join', name: guestOwnName(me.username) });
      router.push(`/battle/group/${next}`);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not join the next game.'));
      setOpening(false);
    }
  }
  const finished = view?.phase === 'finished';
  // The people you just played with are the easiest friends to make.
  const friends = useBefriend(finished && Boolean(me) && !guest);
  // The last question scrolled the page down, past the top of the result.
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (finished && wasPlaying.current) window.scrollTo(0, 0);
    wasPlaying.current = view?.phase === 'question' || view?.phase === 'reveal';
  }, [finished, view?.phase]);
  const myPlace = view?.ranking.find((p) => p.id === userId)?.rank;
  if (status === 'loading') return <LoadingBattle />;
  // The battle page itself needs an account.
  const exit = guest
    ? { href: '/', label: 'Go to the home page' }
    : { href: '/battle', label: 'Back to battles' };
  return (
    <>
      <div className="space-y-5">
        {guest ? null : (
          <Link href="/battle" className="text-sm text-ink-muted hover:text-ink">
            ← Back to battles
          </Link>
        )}
        <header className="flex flex-wrap items-center gap-3">
          <div className="flex-1">
            <p className="text-xs uppercase tracking-widest text-blue-700 dark:text-blue-300">
              Group battle
            </p>
            <h1 className="mt-1 font-mono text-3xl font-bold tracking-[0.2em] text-ink">{code}</h1>
          </div>
          {/* Nobody can join once the game has started. */}
          {view?.phase === 'lobby' && !view.removed ? (
            <div className="flex gap-2">
              <button type="button" className="btn-ghost text-sm" onClick={() => void copyCode()}>
                <Copy className="h-4 w-4" aria-hidden />
                Copy code
              </button>
              <button type="button" className="btn-ghost text-sm" onClick={() => setScanning(true)}>
                <QrCode className="h-4 w-4" aria-hidden />
                QR code
              </button>
            </div>
          ) : null}
        </header>
        {scanning && view?.phase === 'lobby' ? (
          <QrWindow
            title="Scan to join"
            url={buildPartyLink(window.location.origin, code)}
            caption={<span className="font-mono text-2xl tracking-[0.2em]">{code}</span>}
            onClose={() => setScanning(false)}
          />
        ) : null}
        {error && missing ? (
          <div role="alert">
            <EmptyState
              icon={<Swords className="h-9 w-9 text-ink-muted" aria-hidden />}
              title={error}
              action={
                <Link href={exit.href} className="btn-primary mt-1">
                  {guest ? exit.label : 'Go to battles'}
                </Link>
              }
            />
          </div>
        ) : error && !view ? (
          <LoadError message={error} onRetry={load} />
        ) : error ? (
          <p role="alert" className="panel p-5 text-red-700 dark:text-red-300">
            {error}{' '}
            <button type="button" className="underline" onClick={() => void load()}>
              Retry
            </button>
          </p>
        ) : null}
        {!view && !error ? <LoadingBattle /> : null}
        {/* Always here, so a screen reader hears how the game ended. */}
        <p role="status" className="sr-only">
          {view?.phase === 'finished' && me
            ? `The game is over. Your place: ${view.ranking.find((p) => p.id === userId)?.rank} of ${view.players.length}, with ${formatCount(me.score, 'point')}.`
            : ''}
        </p>
        {view?.removed && view.phase !== 'cancelled' ? (
          <section className="panel space-y-4 p-8 text-center">
            <p role="status" className="text-ink-muted">
              The host removed you from this group.
            </p>
            <Link href={exit.href} className="btn-primary">
              {exit.label}
            </Link>
          </section>
        ) : view ? (
          <>
            {view.phase === 'lobby' ? (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
                <section className="panel space-y-4 p-6">
                  <div className="flex justify-between gap-3">
                    <h2 className="text-xl font-semibold text-ink">Waiting room</h2>
                    <span className="text-sm text-ink-muted">
                      {view.players.length}/300 players
                    </span>
                  </div>
                  <p className="text-sm text-ink-muted">
                    {guest
                      ? 'Questions about Wikipedia cards, the same for everyone.'
                      : 'Each player can propose one Rare or higher card. Catalog cards fill any gaps.'}
                  </p>
                  {!me && guest ? (
                    <PartyGuestForm
                      code={code}
                      busy={busy}
                      full={view.players.length >= 300}
                      onJoin={(name) => void mutate({ action: 'join', name })}
                    />
                  ) : !me ? (
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy || view.players.length >= 300}
                      onClick={() => void mutate({ action: 'join' })}
                    >
                      Join group
                    </button>
                  ) : (
                    <>
                      {view.players.some((p) => p.card) ? (
                        <p className="text-xs text-blue-700 dark:text-blue-300">
                          {formatCount(view.players.filter((p) => p.card).length, 'card')} proposed
                        </p>
                      ) : null}
                      <ul className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                        {view.players.map((p) => (
                          <li
                            className="flex items-center gap-3 rounded-xl bg-surface-sunken p-3"
                            key={p.id}
                          >
                            <UserAvatar
                              username={p.username}
                              avatarCard={view.photos?.[p.id] ?? null}
                              size={36}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm text-ink">
                                <span translate="no">
                                  {p.id === userId ? guestOwnName(p.username) : p.username}
                                </span>
                                {p.id === userId ? ' (you)' : ''}
                              </p>
                              <p className="truncate text-xs text-ink-muted">
                                {p.card?.title ?? 'No card proposed'}
                              </p>
                            </div>
                            {p.id === view.hostId ? (
                              <Crown
                                className="h-4 w-4 text-amber-700 dark:text-amber-300"
                                aria-label="Host"
                              />
                            ) : isHost ? (
                              <button
                                type="button"
                                className="btn-ghost -my-1 -mr-1 min-h-10 min-w-10 shrink-0 !p-2"
                                aria-label={`Remove ${p.username}`}
                                onClick={() => setRemoving(p)}
                              >
                                <X className="h-4 w-4" aria-hidden />
                              </button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      <div className={cn('grid gap-2', !guest && 'grid-cols-2')}>
                        <button
                          type="button"
                          // The next thing to do until the group is large enough to start.
                          className={cn(
                            'text-sm',
                            view.players.length < 3 ? 'btn-primary' : 'btn-ghost',
                          )}
                          onClick={() => void shareInvite()}
                        >
                          <Share2 className="h-4 w-4" aria-hidden />
                          Share the link
                        </button>
                        {guest ? null : (
                          <button
                            type="button"
                            className="btn-ghost text-sm"
                            onClick={() => setInviting(true)}
                          >
                            <Users className="h-4 w-4" aria-hidden />
                            Invite friends
                          </button>
                        )}
                      </div>
                      {!isHost && view.hostAway ? (
                        <p className="text-center text-sm text-ink-muted">
                          {guest
                            ? 'The host has left. A player with an account can start the game.'
                            : 'The host has left. Any player can start the game.'}
                        </p>
                      ) : null}
                      {isHost || (view.hostAway && !guest) ? (
                        <GameLength length={length ?? view.length} onPick={setLength} />
                      ) : null}
                      {isHost || (view.hostAway && !guest) ? (
                        <button
                          type="button"
                          className="btn-primary w-full"
                          disabled={busy || view.players.length < 3}
                          onClick={() =>
                            void mutate({ action: 'start', length: length ?? view.length })
                          }
                        >
                          Start game
                        </button>
                      ) : view.hostAway ? null : (
                        <p className="text-center text-sm text-ink-muted">Waiting for the host…</p>
                      )}
                      {view.players.length < 3 ? (
                        <p className="text-center text-xs text-ink-muted">
                          At least three players are needed to start.
                        </p>
                      ) : null}
                      <button
                        type="button"
                        className="btn-ghost w-full text-sm"
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            const result = await updateParty(code, { action: 'leave' });
                            router.push(exit.href);
                            return result;
                          })
                        }
                      >
                        Leave group
                      </button>
                    </>
                  )}
                </section>
                {me && !guest ? (
                  <aside className="panel space-y-4 p-5">
                    <h2 className="font-semibold text-ink">Your card</h2>
                    {me.card ? (
                      <BattleCardFace card={me.card} />
                    ) : (
                      <div className="flex h-20 items-center justify-center rounded-xl border border-dashed border-surface-border text-sm text-ink-muted lg:h-44">
                        Choose a topic for the group
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      className="btn-ghost w-full ring-1 ring-surface-border"
                      onClick={() => setPicker(true)}
                    >
                      {me.card ? 'Change proposal' : 'Propose a card'}
                    </button>
                  </aside>
                ) : null}
              </div>
            ) : null}
            {['question', 'reveal'].includes(view.phase) && !me ? (
              <section className="panel space-y-2 p-8 text-center">
                <h2 className="text-xl font-semibold text-ink">This game has already started</h2>
                <p className="text-ink-muted">
                  Question {view.index + 1} of {view.total}. Stay here to join the next game.
                </p>
              </section>
            ) : null}
            {view.question && me ? (
              <PartyQuiz
                view={view}
                busy={busy}
                onAnswer={(answer) => void mutate({ action: 'answer', index: view.index, answer })}
                userId={userId}
                onReact={(reaction) => void react(view.index, reaction)}
              />
            ) : null}
            {view.phase === 'cancelled' ? (
              <section className="panel space-y-4 p-8 text-center">
                <p role="status" className="text-ink-muted">
                  Group closed or expired.
                </p>
                <Link href={exit.href} className="btn-primary">
                  {exit.label}
                </Link>
              </section>
            ) : null}
            {view.phase === 'finished' || (me && view.phase !== 'lobby') ? (
              <section className="panel space-y-4 p-6">
                {finished && me && myPlace ? (
                  <div className="flex flex-col items-center gap-1 pb-2 text-center">
                    <Trophy
                      className={cn(
                        'h-12 w-12',
                        (me.score > 0 && MEDAL_TEXT[myPlace]) || 'text-ink-muted',
                      )}
                      aria-hidden
                    />
                    <p className="font-display text-3xl font-bold text-ink">
                      {partyResult(view.ranking, userId)}
                    </p>
                    <p className="text-ink-muted">{formatCount(me.score, 'point')}</p>
                    <button
                      type="button"
                      className="btn-ghost mt-3"
                      onClick={() => void shareResult(view)}
                    >
                      <Share2 className="h-4 w-4" aria-hidden />
                      Share my result
                    </button>
                  </div>
                ) : null}
                <h2 className="flex items-center gap-2 text-xl font-semibold text-ink">
                  {finished ? null : (
                    <Trophy className="h-5 w-5 text-amber-700 dark:text-amber-300" aria-hidden />
                  )}
                  {finished ? 'Final ranking' : 'Leaderboard'}
                </h2>
                {view.phase === 'finished' ? (
                  <p className="text-sm text-ink-muted">
                    {view.players.length} players · {view.total} questions
                  </p>
                ) : null}
                {me && !finished ? (
                  <p className="rounded-xl bg-blue-500/10 p-4 text-blue-700 dark:text-blue-200">
                    Your place: #{myPlace} · {formatCount(me.score, 'point')}
                  </p>
                ) : null}
                <ol className="max-h-96 space-y-2 overflow-y-auto">
                  {view.ranking.map((p) => (
                    <li
                      key={p.id}
                      className={`flex items-center gap-3 rounded-lg p-3 ${p.id === userId ? 'bg-blue-500/10 text-blue-900 dark:text-white' : 'bg-surface-sunken text-ink-secondary'}`}
                    >
                      <span
                        className={cn('w-10 font-mono', MEDAL_TEXT[p.rank] ?? 'text-ink-muted')}
                      >
                        #{p.rank}
                      </span>
                      <UserAvatar
                        username={p.username}
                        avatarCard={view.photos?.[p.id] ?? null}
                        size={32}
                      />
                      {finished && p.id !== userId && !guest && !isPartyGuestId(p.id) ? (
                        <Link
                          prefetch={false}
                          href={`/profile?userId=${encodeURIComponent(p.id)}`}
                          translate="no"
                          className="min-w-0 flex-1 [overflow-wrap:anywhere] hover:underline"
                        >
                          {p.username}
                        </Link>
                      ) : (
                        <span translate="no" className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {p.username}
                        </span>
                      )}
                      <Reaction of={view.reactions?.[p.id]} />
                      {finished && me && p.id !== userId && !guest && !isPartyGuestId(p.id) ? (
                        <AddFriendButton player={p} friends={friends} inList />
                      ) : null}
                      <span className="min-w-16 shrink-0 text-right font-mono text-sm">
                        {p.score} pts
                      </span>
                    </li>
                  ))}
                </ol>
                {finished && (!me || guest) && !view.next && live ? (
                  <p className="text-sm text-ink-muted">
                    If they play again, you can join them from here.
                  </p>
                ) : null}
                {view.phase === 'finished' ? (
                  <div className="flex flex-wrap gap-3">
                    {me && !guest ? (
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={opening}
                        onClick={() => void playAgain()}
                      >
                        {view.next && view.next.by !== me.username
                          ? `Join ${view.next.by}'s next game`
                          : 'Play again'}
                      </button>
                    ) : view.next ? (
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={opening}
                        onClick={() => void joinNext(view.next!.code)}
                      >
                        Join {view.next.by}&apos;s next game
                      </button>
                    ) : null}
                    {guest ? (
                      <Link
                        className={view.next ? 'btn-ghost' : 'btn-primary'}
                        href={GUEST_PACK_PATH}
                      >
                        Open a free pack
                      </Link>
                    ) : (
                      <Link
                        className={me || view.next ? 'btn-ghost' : 'btn-primary'}
                        href="/battle"
                      >
                        Back to battles
                      </Link>
                    )}
                  </div>
                ) : null}
              </section>
            ) : null}
            {finished ? <Highlights of={view.highlights} /> : null}
            {finished ? <PartyRecap questions={view.recap} players={view.players.length} /> : null}
            <details className="panel p-4 text-sm text-ink-muted">
              <summary className="cursor-pointer text-ink-body">How to score points</summary>
              <p className="mt-3">
                Everyone gets the same question and 15 seconds to answer. A correct answer earns
                points based on how many players got it right:
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>Fewer than 10% correct: 30 points</li>
                <li>10% to 50% correct: 20 points</li>
                <li>More than 50% correct: 10 points</li>
              </ul>
              <p className="mt-2">
                A wrong or unanswered question earns 0 points. Answer speed and card rarity do not
                change your score. Group battles are just for fun: they pay no WikiCoins and do not
                count in any ranking.
              </p>
            </details>
          </>
        ) : null}
        {inviting && view?.phase === 'lobby' ? (
          <PlayerPickerModal
            title="Invite friends"
            label="Invite friends to this group battle"
            settled={{
              ...invited,
              ...Object.fromEntries(view.players.map((p) => [p.id, 'Here'])),
            }}
            onClose={() => setInviting(false)}
            onPick={(friend) => void inviteFriend(friend)}
            above={<GuildInvite code={code} sent={guildTold} onSent={setGuildTold} />}
          />
        ) : null}
        {removing && isHost && view?.phase === 'lobby' ? (
          <ConfirmDialog
            title={`Remove ${removing.username}?`}
            confirmLabel="Remove"
            danger
            busy={busy}
            onCancel={() => setRemoving(null)}
            onConfirm={() => {
              setRemoving(null);
              void mutate({ action: 'remove', playerId: removing.id });
            }}
          >
            They cannot come back to this group.
          </ConfirmDialog>
        ) : null}
        {/* The host can start while a card is being chosen: the questions are timed. */}
        {picker && view?.phase === 'lobby' ? (
          <OwnedCardPicker
            battle
            rareOrHigher
            busy={busy}
            onClose={() => setPicker(false)}
            unavailableReason={(card) => deckUnavailableReason(card, [])}
            onSelect={(card) => {
              setPicker(false);
              void mutate({ action: 'propose', cardId: card.userCardId });
            }}
          />
        ) : null}
      </div>
    </>
  );
}

/** Posts the invitation in the player's guild chat; nothing for a guild of one. */
function GuildInvite({
  code,
  sent,
  onSent,
}: {
  code: string;
  sent: boolean;
  onSent: (sent: boolean) => void;
}) {
  const { notify } = useToast();
  const [guild, setGuild] = useState<MyGuild | null>(null);
  useEffect(() => {
    let stale = false;
    getMyGuild()
      .then(({ guild: mine }) => {
        if (!stale) setGuild(mine);
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, []);
  if (!guild || (guild.playerCount ?? guild.memberCount) < 2) return null;
  async function tell(guildId: string) {
    onSent(true);
    try {
      await postGuildMessage(guildId, buildPartyLink(window.location.origin, code));
    } catch (cause) {
      onSent(false);
      notify(errorMessage(cause, 'Could not post in your guild chat.'));
    }
  }
  return (
    <button
      type="button"
      disabled={sent}
      onClick={() => void tell(guild.id)}
      className="btn-ghost w-full shrink-0 !justify-start"
    >
      <Users className="h-4 w-4 shrink-0" aria-hidden />
      <span translate="no" className="min-w-0 flex-1 truncate text-left">
        {guild.name}
      </span>
      <span className="shrink-0 text-xs text-ink-muted">{sent ? 'Invited' : 'Guild chat'}</span>
    </button>
  );
}

/** How long the host wants the game to be. */
function GameLength({ length, onPick }: { length: number; onPick: (length: number) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="Number of questions"
      onKeyDown={moveWithArrows}
      className="flex flex-wrap items-center gap-2"
    >
      <span className="text-sm text-ink-secondary" aria-hidden>
        Questions
      </span>
      {PARTY_LENGTHS.map((choice) => (
        <button
          key={choice}
          type="button"
          role="radio"
          aria-checked={choice === length}
          tabIndex={choice === length ? 0 : -1}
          onClick={() => onPick(choice)}
          className={cn(
            'min-h-10 min-w-12 flex-1 rounded-lg border px-3 text-sm font-medium tabular-nums transition-colors',
            choice === length
              ? 'border-blue-400 bg-blue-500/10 text-blue-700 dark:text-blue-300'
              : 'border-surface-border bg-surface-sunken text-ink-secondary hover:border-slate-500',
          )}
        >
          {choice}
        </button>
      ))}
    </div>
  );
}

/** The card a question is about, small beside its title. */
function CardPicture({ card }: { card: NonNullable<PartyView['question']>['card'] }) {
  const [blur] = useArtworkBlur();
  const [words] = useBlockedWords();
  if (!card.image) return null;
  const blurred = blur && (card.isSensitive || matchesBlockedWords(words, card.title));
  return (
    <div className="h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-surface-sunken" aria-hidden>
      <div
        className={cn('h-full bg-cover bg-[center_20%]', blurred && 'scale-110 blur-[8px]')}
        style={{ backgroundImage: `url(${JSON.stringify(card.image)})` }}
      />
    </div>
  );
}

const HIGHLIGHT = {
  fastest: { label: 'Fastest', Icon: Zap, tint: 'text-amber-600 dark:text-amber-300' },
  streak: { label: 'Best streak', Icon: Flame, tint: 'text-orange-700 dark:text-orange-400' },
  alone: { label: 'Lone expert', Icon: Lightbulb, tint: 'text-emerald-700 dark:text-emerald-300' },
  toughest: {
    label: 'Toughest question',
    Icon: Mountain,
    tint: 'text-blue-700 dark:text-blue-300',
  },
} as const;

/** The moments of the game its players will talk about. */
function Highlights({ of }: { of: PartyView['highlights'] }) {
  if (of.length === 0) return null;
  return (
    <section className="panel space-y-4 p-5" aria-labelledby="party-highlights">
      <h2 id="party-highlights" className="font-semibold text-ink">
        Highlights
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {of.map(({ kind, who, detail }) => {
          const { label, Icon, tint } = HIGHLIGHT[kind];
          return (
            <li key={kind} className="flex items-center gap-3 rounded-lg bg-surface-sunken p-3">
              <Icon className={cn('h-6 w-6 shrink-0', tint)} aria-hidden />
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-widest text-ink-muted">{label}</p>
                <p translate="no" className="font-medium text-ink [overflow-wrap:anywhere]">
                  {who}
                </p>
                <p className="text-sm text-ink-muted">{detail}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What a player thinks of the answer, beside their name. */
function Reaction({ of }: { of: number | undefined }) {
  const reaction = of === undefined ? undefined : PARTY_REACTIONS[of];
  if (!reaction) return null;
  return (
    <span role="img" aria-label={reaction[1]} className="animate-fade-in shrink-0 text-xl">
      {reaction[0]}
    </span>
  );
}

/** One tap to laugh or sigh together while the answer is shown. */
function Reactions({
  sent,
  userId,
  onReact,
}: {
  sent: Record<string, number>;
  userId: string;
  onReact: (reaction: number) => void;
}) {
  const [tapped, setTapped] = useState<number | null>(null);
  const mine = tapped ?? sent[userId];
  const everyone = Object.values(mine === undefined ? sent : { ...sent, [userId]: mine });
  return (
    <div role="group" aria-label="React" className="flex flex-wrap gap-2">
      {PARTY_REACTIONS.map(([emoji, name], i) => {
        const count = everyone.filter((one) => one === i).length;
        return (
          <button
            key={name}
            type="button"
            aria-pressed={mine === i}
            aria-label={count > 0 ? `${name}, ${count}` : name}
            className={cn(
              'flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-2.5 text-xl ring-1 transition-colors',
              mine === i
                ? 'bg-blue-500/15 ring-blue-500/50'
                : 'bg-surface-sunken ring-surface-border hover:bg-surface-raised',
            )}
            onClick={() => {
              if (mine === i) return;
              setTapped(i);
              onReact(i);
            }}
          >
            <span aria-hidden>{emoji}</span>
            {count > 0 ? (
              <span aria-hidden className="font-mono text-sm text-ink-body">
                {count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

function PartyQuiz({
  view,
  busy,
  userId,
  onAnswer,
  onReact,
}: {
  view: PartyView;
  busy: boolean;
  userId: string;
  onAnswer: (answer: number) => void;
  onReact: (reaction: number) => void;
}) {
  const [seconds, setSeconds] = useState(0);
  // Shown as chosen at once: on a slow phone the server's word takes seconds.
  const [tapped, setTapped] = useState<{ index: number; answer: number } | null>(null);
  useEffect(() => {
    const offset = view.serverTime - Date.now();
    const tick = () =>
      setSeconds(Math.max(0, Math.ceil(((view.endsAt ?? 0) - Date.now() - offset) / 1000)));
    tick();
    const timer = setInterval(tick, 200);
    return () => clearInterval(timer);
  }, [view.serverTime, view.endsAt]);
  const question = view.question!;
  const reveal = view.phase === 'reveal';
  const correct = view.reveal?.correctOption;
  const panelRef = useRef<HTMLElement>(null);
  const promptRef = useRef<HTMLParagraphElement>(null);
  useQuestionInView(panelRef, promptRef, reveal ? null : String(view.index));
  return (
    <section
      ref={panelRef}
      // Tight on a phone, so the picture, the question and four answers fit on one screen.
      className="panel space-y-4 p-4 sm:space-y-5 sm:p-6"
    >
      {/* Zero height and sticky: the clock stays on screen under a long question. */}
      <div className="sticky top-20 z-20 flex h-0 justify-end">
        <div className="h-fit rounded-xl bg-[var(--panel-solid)]">
          <div
            role="timer"
            aria-label={`${formatCount(seconds, 'second')} remaining`}
            className={`rounded-xl px-4 py-3 font-mono text-2xl font-bold ${seconds <= 5 && !reveal ? 'bg-red-500/15 text-red-700 dark:text-red-300' : 'bg-blue-500/10 text-blue-700 dark:text-blue-300'}`}
          >
            {seconds}s
          </div>
        </div>
      </div>
      <div className="!mt-0 flex items-start gap-4 pr-24">
        <CardPicture card={question.card} />
        <div className="min-w-0 flex-1">
          <p className="text-xs uppercase tracking-widest text-blue-700 dark:text-blue-300">
            Question {view.index + 1}/{view.total}
          </p>
          <h2 className="mt-2 text-lg font-semibold text-ink">{question.card.title}</h2>
          <p className="mt-1 text-xs text-ink-muted">
            {question.proposedBy ? `Proposed by ${question.proposedBy}` : 'From the catalog'}
          </p>
        </div>
      </div>
      <p ref={promptRef} tabIndex={-1} className="text-xl text-ink outline-none">
        {question.quiz.prompt}
      </p>
      <QuizOptions
        // New buttons for each question, or the last right answer's green fades out on this one.
        key={view.index}
        options={question.quiz.options}
        chosen={view.myAnswer ?? (busy && tapped?.index === view.index ? tapped.answer : null)}
        correct={correct}
        counts={view.reveal?.counts}
        disabled={busy || reveal || view.myAnswer !== null || seconds === 0}
        onAnswer={(answer) => {
          setTapped({ index: view.index, answer });
          onAnswer(answer);
        }}
      />
      {reveal ? (
        <p
          className={
            view.myAnswer === correct
              ? 'font-semibold text-green-700 dark:text-green-300'
              : 'text-ink-muted'
          }
        >
          {/* The countdown stays out: a screen reader would read it every second. */}
          <span role="status">
            {view.myAnswer === null
              ? 'No answer'
              : view.myAnswer === correct
                ? `+${view.reveal?.points} points${(view.reveal?.points ?? 0) >= 30 ? '. Fewer than 10% got it!' : (view.reveal?.points ?? 0) >= 20 ? '. At most half got it!' : ''}`
                : 'Incorrect'}
          </span>{' '}
          · {view.index + 1 === view.total ? 'Final ranking' : 'Next question'} in {seconds}s
        </p>
      ) : null}
      {view.reactions ? (
        <Reactions key={view.index} sent={view.reactions} userId={userId} onReact={onReact} />
      ) : null}
      {reveal && correct !== undefined ? (
        <FactExplanation
          card={question.card}
          answer={question.quiz.options[correct] ?? ''}
          explanation={question.quiz.explanation}
        />
      ) : null}
      {reveal ? null : (
        <p role="status" className="text-sm text-ink-muted">
          {view.myAnswer !== null ? 'Answer saved' : 'Your first choice is final'} ·{' '}
          {view.answersIn}/{view.players.length} answered
        </p>
      )}
    </section>
  );
}
