'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { EmptyState } from '@/components/empty-state';
import { LoadError } from '@/components/load-error';
import { Loader2, Shield, Sparkles, Trophy, Swords } from 'lucide-react';
import { readBattle, updateBattle } from '@/lib/wiki-battle-client';
import { ApiError, getCollection, errorMessage } from '@/lib/api-client';
import {
  BATTLE_DECK_CARDS,
  battleCoins,
  paidBattleCoins,
  DEFENSE_QUESTION_MS,
  LAST_ANSWER_MS,
  battleReadMs,
  isYourMove,
  lastAnswerView,
  TIMED_OUT,
  WIKI_BATTLE_WIN_COINS,
  type BattleView,
} from '@/lib/wiki-battle';
import {
  BattleCardFace,
  BattleGate,
  LoadingBattle,
  QuizOptions,
  useBattleResource,
} from '@/components/wiki-battle-shared';
import { OwnedCardPicker } from '@/components/owned-card-picker';
import { ModalShell } from '@/components/modal-shell';
import { Reactions } from '@/components/battle-reactions';
import { BattleRecap, FactExplanation } from '@/components/battle-fact';
import { ShareResultButton } from '@/components/share-result-button';
import { AddFriendButton } from '@/components/add-friend-button';
import { useBefriend } from '@/components/use-befriend';
import { battleShareText } from '@/lib/battle-share';
import { BattleHighlightsPanel, RematchButton } from '@/components/battle-highlights';
import { RatingChange, UnratedNote } from '@/components/battle-ladder';
import { SavedDecks, type DeckCard } from '@/components/saved-decks';
import { PLAYER_BALANCE_REFRESH_EVENT } from '@/components/player-provider';
import { flyCoins } from '@/components/coin-flight';
import { cn } from '@/lib/cn';
import { PAID_BATTLES_PER_PAIR, REDUCED_BATTLES_PER_PAIR } from '@/lib/fair-play';
import { formatCount } from '@/lib/format';
import { BATTLE_FINISHED_EVENT } from '@/lib/pwa';
import { trendingKey } from '@/lib/trending';
import { useTrendingToday } from '@/components/trending-panel';
import { useQuestionInView } from '@/components/use-question-in-view';
import { useStartCall } from '@/components/use-start-call';
import { useBattleSounds } from '@/components/use-battle-sounds';
import {
  DeckPickerFooter,
  DeckSlots,
  DeckSummary,
  deckUnavailableReason,
  strongestDeck,
} from '@/components/battle-deck';
import {
  BattleMenu,
  HpPanel,
  TurnBanner,
  TurnClock,
  TurnImpact,
  turnResult,
  useRecentChange,
} from '@/components/battle-turn';

/** A battle out of sight still asks whose turn it is, this often and for this long. */
const CALL_BACK_ASK_MS = 10_000;
const CALL_BACK_LIMIT_MS = 5 * 60 * 1000;

/** How long after its end a battle's page still looks for the rival's reaction. */
const REACTIONS_AFTER_MS = 2 * 60 * 1000;

/** Where the lights sit around the trophy, in rem from its centre. */
const TROPHY_LIGHTS = [
  [-5.5, -0.9, 6],
  [-4.1, 1.1, 4],
  [-3.1, -1.5, 5],
  [-2.4, 0.4, 3],
  [2.4, -0.5, 3],
  [3, 1.3, 5],
  [4.3, -1.3, 4],
  [5.6, 0.5, 6],
] as const;

/** The winner's trophy drops in, with gold lights around it. */
function WinningTrophy() {
  return (
    <div className="relative mx-auto h-14 w-14" aria-hidden>
      {TROPHY_LIGHTS.map(([x, y, size], i) => (
        <span
          key={i}
          className="absolute animate-sparkle-twinkle rounded-full bg-amber-300 shadow-[0_0_8px_2px_rgba(251,191,36,0.7)] motion-reduce:animate-none"
          style={{
            left: `calc(50% + ${x}rem)`,
            top: `calc(50% + ${y}rem)`,
            width: size,
            height: size,
            animationDelay: `${i * 0.17}s`,
          }}
        />
      ))}
      <Trophy className="h-14 w-14 animate-trophy-land text-amber-600 drop-shadow-[0_0_14px_rgba(251,191,36,0.55)] motion-reduce:animate-none dark:text-amber-300" />
    </div>
  );
}

export function WikiBattleMatch({ id }: { id: string }) {
  const { data: session, status } = useSession();
  const [live, setLive] = useState(true);
  const sawItPlayed = useRef(false);
  const read = useCallback(async () => {
    const view = await readBattle(id);
    if (view.status === 'active') sawItPlayed.current = true;
    // Two players who just finished may still react: the page listens a little longer.
    const mayReact = sawItPlayed.current && !view.players.some((p) => p.isBot);
    if (view.status === 'cancelled' || (view.status === 'completed' && !mayReact)) setLive(false);
    return view;
  }, [id]);
  const [signature, setSignature] = useState('');
  const recent = useRecentChange(signature);
  const [pollMs, setPollMs] = useState(2_000);
  const {
    view: latest,
    busy,
    error,
    missing,
    act,
    load,
  } = useBattleResource(read, live, status === 'authenticated', pollMs);
  const [deck, setDeck] = useState<DeckCard[]>([]);
  const trending = useTrendingToday();
  const [deckNote, setDeckNote] = useState<string | null>(null);
  // The cards ticked in the open picker; null while it is closed.
  const [draft, setDraft] = useState<DeckCard[] | null>(null);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [forfeit, setForfeit] = useState(false);
  const userId = session?.user?.id ?? '';
  const view = useLastAnswer(latest, userId);
  // Anything that moves the battle along: read quickly for two minutes after.
  const nextSignature = view
    ? [
        view.status,
        view.history.length,
        view.pending?.cardId ?? '',
        view.pending?.answers.length ?? 0,
        view.pending?.openedAt ?? '',
        view.players.map((p) => Number(p.deckReady)).join(''),
      ].join('|')
    : '';
  useEffect(() => {
    setSignature(nextSignature);
  }, [nextSignature]);
  const nextPollMs = battleReadMs(latest, userId, recent);
  useEffect(() => {
    setPollMs(nextPollMs);
  }, [nextPollMs]);
  // A rival's answer can take a minute, spent in another tab.
  const over = ['completed', 'cancelled'].includes(latest?.status ?? '');
  const waiting =
    latest !== null && !over && !isYourMove(latest, userId) && !latest.players.some((p) => p.isBot);
  useStartCall(waiting, latest !== null && !waiting, load, CALL_BACK_LIMIT_MS, {
    call: over ? 'Your battle is over!' : 'Your turn!',
    askMs: CALL_BACK_ASK_MS,
  });
  const defenseHeld = useDefenseHold(view, userId);
  useBattleSounds(view, userId);
  // The turn history grows above the result, which can end up off screen.
  const result = useRef<HTMLElement>(null);
  const winCoins = useRef<HTMLParagraphElement>(null);
  const lastStatus = useRef(view?.status);
  useEffect(() => {
    const ended = lastStatus.current === 'active' && view?.status === 'completed';
    lastStatus.current = view?.status;
    if (!ended) return;
    window.dispatchEvent(new Event(BATTLE_FINISHED_EVENT));
    // After the browser has kept its own place in the page.
    const frame = requestAnimationFrame(() => result.current?.scrollIntoView?.({ block: 'start' }));
    // The coins leave once the trophy has landed. Only a win that paid has them to send.
    const coins = setTimeout(
      () => winCoins.current && flyCoins(winCoins.current.getBoundingClientRect()),
      700,
    );
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(coins);
    };
  }, [view?.status]);
  // Each new step starts with the banner. On a phone it is often scrolled away by then.
  const turn = useRef<HTMLDivElement>(null);
  const step =
    view?.status === 'active'
      ? [view.history.length, view.pending?.cardId ?? '', view.turnUserId, defenseHeld].join('|')
      : '';
  const lastStep = useRef(step);
  useEffect(() => {
    const moved = lastStep.current !== '' && step !== '' && lastStep.current !== step;
    lastStep.current = step;
    if (!moved) return;
    const frame = requestAnimationFrame(() => {
      const banner = turn.current;
      if (banner && banner.getBoundingClientRect().top < 64) {
        banner.scrollIntoView?.({ block: 'start' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [step]);
  const openPicker = () => {
    setDraft(deck);
    setDraftNote(null);
  };
  const toggleDraft = (card: DeckCard) => {
    setDraft((current) => {
      if (!current) return current;
      if (current.some((c) => c.userCardId === card.userCardId)) {
        setDraftNote(null);
        return current.filter((c) => c.userCardId !== card.userCardId);
      }
      if (current.length >= BATTLE_DECK_CARDS) {
        setDraftNote('Your deck is full. Untick a card first.');
        return current;
      }
      setDraftNote(null);
      return [...current, card];
    });
  };
  // Cards refused for want of a question leave the deck, and are not suggested again.
  const noQuiz = useRef(new Set<string>());
  const lockDeck = () =>
    act(async () => {
      try {
        return await updateBattle(id, {
          action: 'submit_deck',
          cardIds: deck.map((c) => c.userCardId),
        });
      } catch (cause) {
        const refused = cause instanceof ApiError ? cause.body?.noQuiz : undefined;
        if (refused) {
          for (const copyId of refused) noQuiz.current.add(copyId);
          setDeck((current) => current.filter((c) => !refused.includes(c.userCardId)));
        }
        throw cause;
      }
    });
  async function suggestDeck() {
    setSuggesting(true);
    setDeckNote(null);
    try {
      const { cards } = await getCollection({ sort: 'rarity', limit: 60, facets: false });
      const picked = strongestDeck(cards.filter((card) => !noQuiz.current.has(card.userCardId)));
      setDeck(picked);
      setDeckNote(
        picked.length < BATTLE_DECK_CARDS
          ? 'Not enough free cards for a full deck. Open a pack to get more.'
          : null,
      );
    } catch (cause) {
      setDeckNote(errorMessage(cause, 'Could not suggest a deck.'));
    } finally {
      setSuggesting(false);
    }
  }
  useEffect(() => {
    if (view?.status === 'completed') window.dispatchEvent(new Event(PLAYER_BALANCE_REFRESH_EVENT));
  }, [view?.status]);
  const me = view?.players.find((p) => p.id === userId);
  const other = view?.players.find((p) => p.id !== userId);
  const friends = useBefriend(view?.status === 'completed' && other !== undefined && !other.isBot);
  const mutate = (action: Parameters<typeof updateBattle>[1]) =>
    act(() => updateBattle(id, action));
  useEffect(() => {
    if (!over) return;
    const timer = setTimeout(() => setLive(false), REACTIONS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [over]);
  const turnsPlayed = view?.history.length ?? 0;
  const [sent, setSent] = useState<{ turn: number; reaction: number } | null>(null);
  const reactions: Record<string, number> = { ...view?.reactions };
  if (sent?.turn === turnsPlayed) reactions[userId] = sent.reaction;
  // Beside the game, not through `act`: it must not hold up an attack or an answer.
  const react = (reaction: number) => {
    setSent({ turn: turnsPlayed, reaction });
    updateBattle(id, { action: 'react', turn: turnsPlayed, reaction }).catch(() => undefined);
  };
  const shareText = view?.status === 'completed' ? battleShareText(view, userId) : null;
  const reactionRow =
    other && !other.isBot ? (
      <Reactions
        key={turnsPlayed}
        sent={reactions}
        userId={userId}
        counted={false}
        onReact={react}
      />
    ) : null;
  return (
    <BattleGate>
      <div className="space-y-5">
        <Link href="/battle" className="text-sm text-ink-muted hover:text-ink">
          ← Back to battles
        </Link>
        {missing && view ? (
          // Battles only disappear with the account of a player.
          <section role="status" className="panel p-8 text-center">
            <h1 className="text-xl font-semibold text-ink">Your opponent left the game</h1>
            <p className="mt-2 text-sm text-ink-muted">
              {['completed', 'cancelled', 'pending'].includes(view.status)
                ? 'Their account was deleted, and this battle with it.'
                : 'Their account was deleted, so you win this battle by forfeit.'}
            </p>
          </section>
        ) : error && missing ? (
          <div role="alert">
            <EmptyState
              icon={<Swords className="h-9 w-9 text-ink-muted" aria-hidden />}
              title={error}
              action={
                <Link href="/battle" className="btn-primary mt-1">
                  Go to battles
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
        {view && me && other && !missing ? (
          <>
            <header className="flex items-center gap-3">
              <div className="flex-1">
                <p className="text-xs uppercase tracking-widest text-blue-700 dark:text-blue-300">
                  1v1 battle
                </p>
                <h1 className="mt-1 text-2xl font-bold text-ink">
                  vs{' '}
                  {view.status === 'completed' ? (
                    <Link
                      prefetch={false}
                      href={`/profile?userId=${encodeURIComponent(other.id)}`}
                      className="hover:underline"
                    >
                      {other.username}
                    </Link>
                  ) : (
                    other.username
                  )}
                </h1>
              </div>
              {['active', 'deck_selection'].includes(view.status) ? (
                <BattleMenu
                  onForfeit={() => setForfeit(true)}
                  opponent={other.isBot ? undefined : other}
                />
              ) : null}
            </header>
            {view.status === 'pending' ? (
              <section className="panel space-y-4 p-8 text-center">
                <Shield
                  className="mx-auto h-10 w-10 text-blue-700 dark:text-blue-300"
                  aria-hidden
                />
                <h2 className="text-xl font-semibold text-ink">
                  {view.players[1]!.id === userId
                    ? `${other.username} challenges you to battle!`
                    : `Challenge sent to ${other.username}`}
                </h2>
                {view.players[1]!.id === userId ? (
                  <div className="flex justify-center gap-3">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={busy}
                      onClick={() => void mutate({ action: 'accept' })}
                    >
                      Accept challenge
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={busy}
                      onClick={() => void mutate({ action: 'decline' })}
                    >
                      Decline
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busy}
                    onClick={() => void mutate({ action: 'withdraw_invite' })}
                  >
                    Withdraw invitation
                  </button>
                )}
              </section>
            ) : null}
            {view.status === 'deck_selection' ? (
              <section className="panel flex flex-col gap-4 p-4 sm:p-6">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <h2 className="min-w-0 flex-1 text-xl font-semibold text-ink">
                      Select your deck
                    </h2>
                    <TurnClock expiresAt={view.expiresAt} serverTime={view.serverTime} />
                  </div>
                  {me.deck.length ? null : (
                    <p className="text-sm text-ink-muted">
                      Three different articles. Starting HP is their combined DEF, and the deck
                      cannot change once locked.{' '}
                      {other.deckReady || other.deck.length
                        ? 'Your opponent is ready.'
                        : 'Your opponent is choosing their deck.'}
                    </p>
                  )}
                </div>
                {me.deck.length ? (
                  <p
                    role="status"
                    className="rounded-xl bg-emerald-500/10 p-4 text-emerald-700 dark:text-emerald-300"
                  >
                    Your deck is locked. Waiting for {other.username} to choose their cards…
                  </p>
                ) : (
                  <>
                    <DeckSlots
                      deck={deck}
                      trendingKeys={(title) => trending?.keys.has(trendingKey(title)) ?? false}
                      onAdd={openPicker}
                      onRemove={(card) => {
                        setDeck((current) =>
                          current.filter((c) => c.userCardId !== card.userCardId),
                        );
                        setDeckNote(null);
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      {deck.length ? <DeckSummary deck={deck} className="flex-1" /> : null}
                      <button
                        type="button"
                        className={cn('btn-ghost ml-auto text-sm', !deck.length && 'hidden')}
                        disabled={suggesting}
                        onClick={() => void suggestDeck()}
                      >
                        {suggesting ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                        ) : (
                          <Sparkles className="h-4 w-4" aria-hidden />
                        )}
                        Suggest a deck
                      </button>
                    </div>
                    {deckNote ? (
                      <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
                        {deckNote}
                      </p>
                    ) : null}
                    {/* Last on wide screens, so the lock button stays in view above it. */}
                    <div className="sm:order-1">
                      <SavedDecks
                        deck={deck}
                        onLoad={(cards, note) => {
                          setDeck(cards.slice(0, 3));
                          setDeckNote(note);
                        }}
                      />
                    </div>
                    {/* On a phone the lock button stays in reach above the tab bar. */}
                    <div className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-surface-border bg-[var(--panel)] px-4 py-3 backdrop-blur-md sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
                      {deck.length ? (
                        <button
                          type="button"
                          className="btn-primary w-full sm:w-auto"
                          disabled={deck.length !== BATTLE_DECK_CARDS || busy}
                          onClick={() => void lockDeck()}
                        >
                          {deck.length === BATTLE_DECK_CARDS
                            ? 'Lock deck and fight'
                            : `Choose ${BATTLE_DECK_CARDS - deck.length} more ${BATTLE_DECK_CARDS - deck.length === 1 ? 'card' : 'cards'}`}
                        </button>
                      ) : (
                        // Nothing picked yet: one tap gets a newcomer playing.
                        <button
                          type="button"
                          className="btn-primary w-full sm:w-auto"
                          disabled={suggesting}
                          onClick={() => void suggestDeck()}
                        >
                          {suggesting ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                          ) : (
                            <Sparkles className="h-4 w-4" aria-hidden />
                          )}
                          Suggest a deck
                        </button>
                      )}
                    </div>
                  </>
                )}
              </section>
            ) : null}
            {['active', 'completed'].includes(view.status) ? (
              <>
                {view.status === 'active' ? (
                  <div ref={turn} className="scroll-mt-[4.5rem] sm:scroll-mt-24">
                    <TurnBanner view={view} userId={userId} defenseHeld={defenseHeld} />
                  </div>
                ) : null}
                {/* Always here, so a screen reader hears each result as it lands. */}
                <p role="status" className="sr-only">
                  {turnResult(view, userId)}
                  {view.status === 'completed'
                    ? ` ${view.winnerId === userId ? 'Victory!' : view.winnerId ? 'Defeat.' : 'The battle is a draw.'}`
                    : ''}
                </p>
                {/* A battle that ended before any turn was played: two full bars say nothing. */}
                {view.status === 'completed' && !view.history.length ? null : (
                  <div className="grid grid-cols-2 gap-2 sm:gap-3">
                    {[...view.players]
                      .sort((a, b) => Number(b.id === userId) - Number(a.id === userId))
                      .map((p) => (
                        <HpPanel
                          key={p.id}
                          player={p}
                          isYou={p.id === userId}
                          finished={view.status === 'completed'}
                          reaction={reactions[p.id]}
                        />
                      ))}
                  </div>
                )}
                {view.status === 'completed' ? (
                  <section
                    ref={result}
                    className={`panel scroll-mt-24 space-y-3 p-5 text-center sm:space-y-4 sm:p-8 ${
                      view.winnerId === userId
                        ? 'bg-gradient-to-b from-amber-500/10 to-transparent'
                        : ''
                    }`}
                  >
                    {view.winnerId === userId ? (
                      <WinningTrophy />
                    ) : (
                      <Shield className="mx-auto h-12 w-12 text-ink-muted" aria-hidden />
                    )}
                    <h2 className="text-3xl font-bold text-ink">
                      {view.winnerId === userId ? 'Victory!' : view.winnerId ? 'Defeat' : 'Draw'}
                    </h2>
                    <LastTurnSummary view={view} userId={userId} />
                    <p className="text-sm text-ink-muted">
                      {view.reason === 'forfeit'
                        ? 'Battle ended by forfeit.'
                        : view.reason === 'timeout'
                          ? timeoutSentence(view, userId, other.username)
                          : view.reason === 'ko'
                            ? 'Knockout.'
                            : `All cards played. HP left: ${view.players.map((p) => `${p.id === userId ? 'you' : p.username} ${Math.round((p.hp / p.maxHp) * 100)}%`).join(', ')}.`}
                    </p>
                    {nothingChanged(view) ? (
                      <p className="text-sm text-ink-muted">No coins or rating change.</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap justify-center gap-3">
                          {view.players.map((p, i) => {
                            // A player run by the game earns nothing, so its box would only say zero.
                            if (p.isBot) return null;
                            const coins = paidBattleCoins(view, p.id);
                            const unpaid = view.practice.includes(p.id) && !view.reducedPay;
                            // Past the day's paid battles against the game: points, no coins.
                            const scoreOnly = view.scoreOnly.includes(p.id);
                            const perfect = view.history.filter(
                              (h) => h.defenderId === p.id && h.correct === h.total,
                            ).length;
                            const wins = view.headToHead[i] ?? 0;
                            const notes = [
                              perfect ? formatCount(perfect, 'perfect defense') : null,
                              wins ? formatCount(wins, 'head-to-head win') : null,
                              scoreOnly && view.winnerId === p.id
                                ? 'the win still scores for your guild'
                                : null,
                            ].filter(Boolean);
                            return (
                              <div
                                key={p.id}
                                className={cn(
                                  'min-w-[15rem] rounded-xl bg-surface-sunken p-4',
                                  !other.isBot && 'flex-1',
                                )}
                              >
                                {/* Against a player run by the game, yours is the only box. */}
                                {other.isBot ? null : (
                                  <p
                                    translate={p.id === userId ? undefined : 'no'}
                                    className="mb-1 font-semibold text-ink"
                                  >
                                    {p.id === userId ? 'You' : p.username}
                                  </p>
                                )}
                                <p
                                  ref={
                                    p.id === userId && view.winnerId === userId && coins > 0
                                      ? winCoins
                                      : undefined
                                  }
                                  className={cn(
                                    'font-semibold text-amber-700 dark:text-amber-300',
                                    other.isBot && 'text-lg',
                                  )}
                                >
                                  {unpaid
                                    ? other.isBot
                                      ? 'Practice match: no WikiCoins'
                                      : 'Friendly match: no WikiCoins'
                                    : scoreOnly
                                      ? 'Daily WikiCoin limit reached'
                                      : coins > 0
                                        ? `+${coins} WikiCoins`
                                        : 'No WikiCoins this time'}
                                </p>
                                <RatingChange result={view.rating} playerId={p.id} />
                                {notes.length ? (
                                  <p className="mt-2 text-xs text-ink-muted">{notes.join(' · ')}</p>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                        <UnratedNote result={view.rating} />
                        {view.practice.length > 0 && !other.isBot ? (
                          <p className="text-xs text-ink-muted">
                            Your first {PAID_BATTLES_PER_PAIR} battles a day against the same player
                            pay in full, the next {REDUCED_BATTLES_PER_PAIR} pay a quarter and do
                            not score. After that, play for fun.
                          </p>
                        ) : null}
                      </>
                    )}
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <RematchButton opponent={other} />
                      <AddFriendButton player={other} friends={friends} />
                      {shareText ? (
                        <ShareResultButton title="Battle on WikiDecks" text={shareText} />
                      ) : null}
                      <Link className="btn-ghost" href="/battle">
                        New battle
                      </Link>
                    </div>
                    {reactionRow ? <div className="flex justify-center">{reactionRow}</div> : null}
                  </section>
                ) : null}
                {view.status === 'completed' ? (
                  <BattleHighlightsPanel view={view} userId={userId} />
                ) : null}
                {view.status === 'completed' ? (
                  <BattleRecap history={view.history} players={view.players} userId={userId} />
                ) : null}
                {view.status === 'active' && (defenseHeld || view.history.length > 0) ? (
                  // Seen by the time the next defense comes up, which needs the room on a phone.
                  <div className={cn(view.pending && !defenseHeld && 'max-sm:hidden')}>
                    <TurnImpact view={view} userId={userId} />
                  </div>
                ) : null}
                {view.status === 'active' && !view.pending ? (
                  <section className="panel space-y-4 p-5">
                    <h2 className="font-semibold text-ink">Your cards</h2>
                    <ul className="grid max-w-2xl grid-cols-3 gap-2 sm:gap-3">
                      {me.deck.map((card) => (
                        <li key={card.copyId} className="relative flex flex-col">
                          <button
                            type="button"
                            className="w-full flex-1 disabled:opacity-40"
                            disabled={
                              busy || view.turnUserId !== userId || me.used.includes(card.copyId)
                            }
                            onClick={() =>
                              void mutate({ action: 'submit_attack', cardId: card.copyId })
                            }
                          >
                            <BattleCardFace card={card} compact />
                          </button>
                          {me.used.includes(card.copyId) ? (
                            // Over the picture, so all three cards stay the same height.
                            <p className="pointer-events-none absolute right-1.5 top-1.5 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                              Used
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {view.status === 'active' && view.pending && !defenseHeld ? (
                  <DefenseQuiz
                    key={view.pending.cardId}
                    view={view}
                    userId={userId}
                    busy={busy}
                    onOpen={() =>
                      void mutate({ action: 'open_question', cardId: view.pending!.cardId })
                    }
                    onAnswer={(questionId, answer) =>
                      void mutate({
                        action: 'submit_single_answer',
                        cardId: view.pending!.cardId,
                        questionId,
                        answer,
                      })
                    }
                  />
                ) : null}
                {/* Not while defending: nothing beside the questions. */}
                {view.status !== 'active' || (view.pending && view.pending.attackerId !== userId)
                  ? null
                  : reactionRow}
                {view.history.length ? (
                  <section className="panel p-5">
                    <h2 className="mb-3 font-semibold text-ink">Turn history</h2>
                    <ol className="space-y-2 text-sm text-ink-muted">
                      {view.history.map((turn, i) => (
                        <li key={i} className="flex gap-x-3 rounded-lg bg-surface-sunken p-3">
                          <span className="text-ink-muted">{i + 1}.</span>
                          <span className="min-w-0 flex-1 text-ink-body">
                            {turn.attackerId === userId ? 'You' : other.username} ·{' '}
                            {turn.card.title}
                          </span>
                          {/* Side by side on a wide screen, one above the other on a phone. */}
                          <span className="flex shrink-0 flex-col items-end gap-x-3 sm:flex-row">
                            <span className="max-sm:order-last max-sm:text-xs">
                              {turn.correct}/{turn.total} defended
                            </span>
                            {turn.damage > 0 ? (
                              <strong
                                className={cn(
                                  'whitespace-nowrap font-mono',
                                  turn.attackerId === userId
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-red-600 dark:text-red-300',
                                )}
                              >
                                −{turn.damage.toLocaleString('en-US')} HP
                              </strong>
                            ) : (
                              <strong className="whitespace-nowrap font-mono text-ink-muted">
                                Blocked
                              </strong>
                            )}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </section>
                ) : null}
              </>
            ) : null}
            {view.status === 'cancelled' ? (
              <p role="status" className="panel p-8 text-center text-ink-muted">
                Battle cancelled. No winner or rewards.
              </p>
            ) : null}
            {!['completed', 'cancelled'].includes(view.status) ? (
              <p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                <span className="flex-1">
                  {view.status === 'pending'
                    ? 'An invitation that is not accepted within 24 hours is cancelled.'
                    : 'Each move has 24 hours. A player who lets the clock run out loses; if nobody has attacked yet, the battle is a draw.'}
                </span>
                {view.status === 'pending' ? (
                  <TurnClock expiresAt={view.expiresAt} serverTime={view.serverTime} />
                ) : null}
              </p>
            ) : null}
          </>
        ) : null}
        {draft ? (
          <OwnedCardPicker
            battle
            title={`Choose ${BATTLE_DECK_CARDS} cards`}
            selectedIds={new Set(draft.map((c) => c.userCardId))}
            selectionFull={draft.length >= BATTLE_DECK_CARDS}
            unavailableReason={(card) => deckUnavailableReason(card, draft)}
            onClose={() => setDraft(null)}
            onSelect={toggleDraft}
            emptyMessage={
              <>
                <p>All your cards are in this deck, in an auction or in another battle.</p>
                <Link href="/pack" className="btn-primary mt-3 inline-flex">
                  Open a pack
                </Link>
              </>
            }
            footer={
              <DeckPickerFooter
                draft={draft}
                note={draftNote}
                onUntick={toggleDraft}
                onConfirm={() => {
                  setDeck(draft);
                  setDeckNote(null);
                  setDraft(null);
                }}
              />
            }
          />
        ) : null}
        {forfeit ? (
          <ModalShell title="Forfeit this battle?" onClose={() => !busy && setForfeit(false)}>
            <p className="text-sm text-ink-secondary">
              {view && view.history.length > 0
                ? `Your opponent wins and receives ${WIKI_BATTLE_WIN_COINS} WikiCoins. You receive nothing.`
                : 'Your opponent wins. No WikiCoins are paid for a battle forfeited before the first attack was answered.'}
            </p>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => {
                void mutate({ action: 'forfeit' });
                setForfeit(false);
              }}
            >
              Confirm forfeit
            </button>
          </ModalShell>
        ) : null}
      </div>
    </BattleGate>
  );
}

/**
 * The battle as the player should see it: after their last answer of a defense,
 * that question stays a moment with the right answer marked, then the turn's
 * result comes. Everything that follows (scroll, sounds, coins) waits with it.
 */
function useLastAnswer(latest: BattleView | null, userId: string): BattleView | null {
  const [seen, setSeen] = useState(latest);
  const [held, setHeld] = useState<BattleView | null>(null);
  // While rendering, not in an effect: the next screen must not flash first.
  if (latest !== seen) {
    setSeen(latest);
    const answer = seen && latest ? lastAnswerView(seen, latest, userId) : null;
    if (answer) setHeld(answer);
  }
  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => setHeld(null), LAST_ANSWER_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return held ?? latest;
}

/**
 * When an attack lands right after a turn resolves (a bot answers and strikes
 * back at once), hold the new defense for a moment so the player sees the
 * hit first. Skipped when the system asks for reduced motion.
 */
function useDefenseHold(view: BattleView | null, userId: string): boolean {
  const turns = view?.history.length ?? 0;
  const incoming = Boolean(
    view?.pending &&
    view.pending.attackerId !== userId &&
    view.pending.answers.length === 0 &&
    !view.pending.openedAt,
  );
  const seen = useRef<number | null>(null);
  const [heldFor, setHeldFor] = useState<number | null>(null);
  useEffect(() => {
    const before = seen.current;
    seen.current = turns;
    if (before === null || turns <= before || !incoming) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    setHeldFor(turns);
    const timer = setTimeout(() => setHeldFor(null), 1800);
    return () => clearTimeout(timer);
  }, [turns, incoming]);
  return incoming && heldFor === turns;
}

/**
 * Whole seconds left until `deadline` (server clock), ticking locally. Null
 * until the first tick for this deadline, so a fresh question never reads
 * as already expired.
 */
function useSecondsLeft(deadline: number | null, serverTime: number): number | null {
  const [left, setLeft] = useState<{ deadline: number; seconds: number } | null>(null);
  useEffect(() => {
    if (deadline === null) return;
    const offset = serverTime - Date.now();
    const tick = () =>
      setLeft({
        deadline,
        seconds: Math.max(0, Math.ceil((deadline - Date.now() - offset) / 1000)),
      });
    tick();
    const timer = setInterval(tick, 200);
    return () => clearInterval(timer);
  }, [deadline, serverTime]);
  return deadline !== null && left?.deadline === deadline ? left.seconds : null;
}

function DefenseQuiz({
  view,
  userId,
  busy,
  onOpen,
  onAnswer,
}: {
  view: BattleView;
  userId: string;
  busy: boolean;
  onOpen: () => void;
  onAnswer: (id: string, answer: number) => void;
}) {
  const pending = view.pending!;
  const defending = pending.attackerId !== userId;
  const attacker = view.players.find((p) => p.id === pending.attackerId)!;
  const defender = view.players.find((p) => p.id !== pending.attackerId)!;
  const card = attacker.deck.find((c) => c.copyId === pending.cardId)!;
  const open = pending.openedAt !== null;
  const answeredCount = pending.answers.length;
  // The open question, else the one just answered (for its result).
  const shown = open ? answeredCount : answeredCount - 1;
  const question = shown >= 0 ? pending.questions[shown] : undefined;
  const answered = question ? pending.answers.find((a) => a.questionId === question.id) : undefined;
  // Only answered questions carry one; it names the answer.
  const explanation =
    question && 'explanation' in question
      ? (question.explanation as string | undefined)
      : undefined;
  const seconds = useSecondsLeft(open ? pending.deadline : null, view.serverTime);
  const limit = Math.round(DEFENSE_QUESTION_MS / 1000);
  const panelRef = useRef<HTMLElement>(null);
  const promptRef = useRef<HTMLParagraphElement>(null);
  useQuestionInView(panelRef, promptRef, defending && open && question ? question.id : null);
  // When the clock runs out, record the miss once; the server would too.
  const timedOut = useRef<string | null>(null);
  useEffect(() => {
    if (!defending || !open || !question || seconds !== 0 || busy) return;
    if (timedOut.current === question.id) return;
    timedOut.current = question.id;
    onAnswer(question.id, TIMED_OUT);
  }, [defending, open, question, seconds, busy, onAnswer]);
  return (
    <section ref={panelRef} className="panel space-y-4 p-4 sm:space-y-5 sm:p-6">
      {open ? (
        // Zero height and sticky: the clock stays on screen under a long question.
        <div className="sticky top-20 z-20 flex h-0 justify-end">
          <div className="h-fit rounded-xl bg-[var(--panel-solid)]">
            <div
              role="timer"
              aria-label={`${formatCount(seconds ?? limit, 'second')} remaining`}
              className={`rounded-xl px-4 py-2 font-mono text-2xl font-bold ${(seconds ?? limit) <= 5 ? 'bg-red-500/15 text-red-600 dark:text-red-300' : 'bg-blue-500/10 text-blue-700 dark:text-blue-300'}`}
            >
              {seconds ?? limit}s
            </div>
            <span role="status" className="sr-only">
              {seconds !== null && seconds > 0 && seconds <= 10 ? '10 seconds left' : ''}
            </span>
          </div>
        </div>
      ) : null}
      <div className={`flex flex-wrap items-start gap-4 ${open ? '!mt-0 pr-24' : ''}`}>
        <div className="flex-1 max-sm:basis-full">
          <p className="text-xs uppercase tracking-widest text-blue-700 dark:text-blue-300">
            {defending
              ? 'Your defense'
              : open || answeredCount > 0
                ? `Live: ${defender.username} is answering`
                : `${defender.username}'s defense`}
          </p>
          <h2 className="mt-2 text-xl font-semibold text-ink">{card.title}</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Up to {card.atk.toLocaleString('en-US')} damage
            {question
              ? null
              : pending.total === 1
                ? ` · 1 question, ${limit} seconds`
                : ` · ${pending.total} questions, ${limit} seconds each`}
          </p>
        </div>
        {question ? (
          <span className="rounded-full bg-blue-500/10 px-3 py-1 text-xs text-blue-700 dark:text-blue-300">
            Question {shown + 1}/{pending.total}
          </span>
        ) : null}
      </div>
      {defending && !open && answeredCount === 0 ? (
        // Side by side on a phone too, or the button sits below the screen.
        <div className="flex items-center gap-4 sm:gap-6">
          <div className="w-28 shrink-0 sm:w-[15rem]">
            <BattleCardFace card={card} compact />
          </div>
          <div className="space-y-4 sm:space-y-5">
            <p className="text-ink-muted max-sm:text-sm">
              Wrong or late answers add to the damage.
            </p>
            <button type="button" className="btn-primary" disabled={busy} onClick={onOpen}>
              {busy ? 'Getting your questions ready…' : 'Start defending'}
            </button>
          </div>
        </div>
      ) : null}
      {question ? (
        <>
          <p ref={promptRef} tabIndex={-1} className="text-lg text-ink outline-none">
            {question.prompt}
          </p>
          <QuizOptions
            // New buttons for each question, or the last right answer's green fades out on this one.
            key={question.id}
            options={question.options}
            chosen={answered && answered.submitted >= 0 ? answered.submitted : null}
            correct={answered?.correctOption}
            disabled={!defending || busy || !!answered || seconds === 0}
            onAnswer={(answer) => onAnswer(question.id, answer)}
          />
        </>
      ) : null}
      {answered ? (
        <p
          role="status"
          className={
            answered.submitted === answered.correctOption
              ? 'font-semibold text-green-700 dark:text-green-300'
              : 'font-semibold text-red-600 dark:text-red-300'
          }
        >
          {answered.submitted === answered.correctOption
            ? 'Correct'
            : answered.submitted === TIMED_OUT
              ? 'Time’s up'
              : 'Incorrect'}
        </p>
      ) : null}
      {answered && question ? (
        <FactExplanation
          card={card}
          answer={question.options[answered.correctOption] ?? ''}
          explanation={explanation}
        />
      ) : null}
      {defending && !open && answeredCount > 0 && answeredCount < pending.total ? (
        <button type="button" className="btn-primary" disabled={busy} onClick={onOpen}>
          Next question
        </button>
      ) : null}
    </section>
  );
}

/** Who the 24-hour clock ran out on, and what they had not done. */
function timeoutSentence(view: BattleView, userId: string, opponent: string): string {
  if (!view.winnerId) {
    return 'Nobody attacked before the 24-hour turn clock ran out, so the battle is a draw.';
  }
  const won = view.winnerId === userId;
  // With no turn played, only an unanswered first attack can have decided it.
  if (!view.history.length) {
    return won
      ? `You attacked and ${opponent} didn't answer within 24 hours.`
      : `${opponent} attacked and you didn't answer within 24 hours.`;
  }
  return `${won ? 'Your opponent' : 'You'} let the 24-hour turn clock run out.`;
}

/** Ended before any turn, with no coins for anyone: one line says all there is. */
function nothingChanged(view: BattleView): boolean {
  return (
    !view.history.length &&
    !view.rating &&
    !view.practice.length &&
    view.players.every((p) => p.isBot || battleCoins(view, p.id) === 0)
  );
}

/**
 * A defense resolves as soon as its final answer lands, so the defender never
 * sees how that last question went. Say it on the next screen: the result
 * screen at the end, the next attack choice during the battle.
 */
function LastTurnSummary({ view, userId }: { view: BattleView; userId: string }) {
  if (view.reason === 'forfeit') return null;
  const last = view.history.at(-1);
  if (!last) return null;
  const name = (id: string) => view.players.find((p) => p.id === id)?.username ?? 'Your opponent';
  const attacker = last.attackerId === userId ? 'you' : name(last.attackerId);
  const defender = last.defenderId === userId ? 'You' : name(last.defenderId);
  const outcome = last.damage > 0 ? `${last.damage.toLocaleString('en-US')} HP lost` : 'no damage';
  return (
    <p className="text-sm text-ink-body">
      Last turn: {attacker} attacked with {last.card.title}. {defender} defended {last.correct}/
      {last.total}, {outcome}.
    </p>
  );
}
