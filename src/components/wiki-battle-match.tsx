'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Flag, Link2, Shield, Trophy } from 'lucide-react';
import { readBattle, updateBattle } from '@/lib/wiki-battle-client';
import { getDeckLinks } from '@/lib/api-client';
import { battleAttack } from '@/lib/linked-cards';
import {
  battleCoins,
  DEFENSE_QUESTION_MS,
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
import { BattleRecap, FactExplanation } from '@/components/battle-fact';
import { BattleHighlightsPanel, RematchButton } from '@/components/battle-highlights';
import { RatingChange, UnratedNote } from '@/components/battle-ladder';
import { SavedDecks, type DeckCard } from '@/components/saved-decks';
import { PLAYER_BALANCE_REFRESH_EVENT } from '@/components/player-provider';
import { formatCount } from '@/lib/format';
import { trendingKey } from '@/lib/trending';
import { useTrendingToday } from '@/components/trending-panel';

function listTitles(titles: string[]): string {
  return titles.length > 1
    ? `${titles.slice(0, -1).join(', ')} and ${titles[titles.length - 1]}`
    : (titles[0] ?? '');
}

/** Catalogue ids of the chosen cards linked to another chosen card. */
function useDeckLinks(cardIds: string[]): Set<string> {
  const key = [...cardIds].sort().join(',');
  const [linked, setLinked] = useState<{ key: string; ids: Set<string> }>({
    key: '',
    ids: new Set(),
  });
  useEffect(() => {
    if (key.split(',').filter(Boolean).length < 2) return;
    let cancelled = false;
    getDeckLinks(key.split(','))
      .then(({ linkedIds }) => {
        if (!cancelled) setLinked({ key, ids: new Set(linkedIds) });
      })
      .catch(() => {
        if (!cancelled) setLinked({ key, ids: new Set() });
      });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return linked.key === key ? linked.ids : new Set();
}

export function WikiBattleMatch({ id }: { id: string }) {
  const { data: session, status } = useSession();
  const [live, setLive] = useState(true);
  const read = useCallback(async () => {
    const view = await readBattle(id);
    if (['completed', 'cancelled'].includes(view.status)) setLive(false);
    return view;
  }, [id]);
  const { view, busy, error, act, load } = useBattleResource(
    read,
    live,
    status === 'authenticated',
  );
  const [deck, setDeck] = useState<DeckCard[]>([]);
  const trending = useTrendingToday();
  const linkedIds = useDeckLinks(deck.map((c) => c.id));
  const [deckNote, setDeckNote] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);
  const [forfeit, setForfeit] = useState(false);
  const userId = session?.user?.id ?? '';
  useEffect(() => {
    if (view?.status === 'completed') window.dispatchEvent(new Event(PLAYER_BALANCE_REFRESH_EVENT));
  }, [view?.status]);
  const me = view?.players.find((p) => p.id === userId);
  const other = view?.players.find((p) => p.id !== userId);
  const mutate = (action: Parameters<typeof updateBattle>[1]) =>
    act(() => updateBattle(id, action));
  return (
    <BattleGate>
      <div className="space-y-5">
        <Link href="/battle" className="text-sm text-ink-muted hover:text-ink">
          ← Back to battles
        </Link>
        {error ? (
          <p role="alert" className="panel p-5 text-red-600 dark:text-red-300">
            {error}{' '}
            <button type="button" onClick={() => void load()} className="underline">
              Retry
            </button>
          </p>
        ) : null}
        {!view && !error ? <LoadingBattle /> : null}
        {view && me && other ? (
          <>
            <header className="flex items-center gap-3">
              <div className="flex-1">
                <p className="text-xs uppercase tracking-widest text-blue-700 dark:text-blue-300">
                  1v1 battle
                </p>
                <h1 className="mt-1 text-2xl font-bold text-ink">vs {other.username}</h1>
              </div>
              {['active', 'deck_selection'].includes(view.status) ? (
                <button
                  type="button"
                  className="btn-ghost text-sm text-red-600 dark:text-red-300"
                  onClick={() => setForfeit(true)}
                >
                  <Flag className="h-4 w-4" aria-hidden />
                  Forfeit
                </button>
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
                <p className="text-sm text-ink-muted">
                  Choose your three-card decks after the challenge is accepted.
                </p>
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
              <section className="panel space-y-4 p-6">
                <h2 className="text-xl font-semibold text-ink">Select your deck</h2>
                <p className="text-sm text-ink-muted">
                  Choose three cards. Your starting HP is their combined DEF. Your deck cannot
                  change once locked.
                </p>
                {me.deck.length ? (
                  <p
                    role="status"
                    className="rounded-xl bg-emerald-500/10 p-4 text-emerald-700 dark:text-emerald-300"
                  >
                    Your deck is locked. Waiting for {other.username} to choose their cards…
                  </p>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {deck.map((card) => (
                        <div key={card.userCardId}>
                          <BattleCardFace
                            card={{
                              copyId: card.userCardId,
                              id: card.id,
                              title: card.displayTitle,
                              image: card.imageUrl,
                              rarity: card.rarity,
                              atk: card.atk,
                              def: card.def,
                              trending: trending?.keys.has(trendingKey(card.displayTitle)) ?? false,
                              linked: linkedIds.has(card.id),
                            }}
                          />
                          <button
                            type="button"
                            className="btn-ghost mt-1 w-full text-xs"
                            onClick={() =>
                              setDeck((current) =>
                                current.filter((c) => c.userCardId !== card.userCardId),
                              )
                            }
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                      {deck.length < 3 ? (
                        <button
                          type="button"
                          className="min-h-48 rounded-xl border border-dashed border-blue-400/40 bg-blue-500/5 text-blue-700 hover:bg-blue-500/10 dark:text-blue-300"
                          onClick={() => setPicker(true)}
                        >
                          + Choose a card ({deck.length}/3)
                        </button>
                      ) : null}
                    </div>
                    <p className="flex items-start gap-1.5 text-sm text-ink-secondary">
                      <Link2
                        className="mt-0.5 h-4 w-4 shrink-0 text-violet-700 dark:text-violet-300"
                        aria-hidden
                      />
                      {linkedIds.size
                        ? `${listTitles(
                            deck.filter((c) => linkedIds.has(c.id)).map((c) => c.displayTitle),
                          )} are linked on Wikipedia, so each attacks with +10% in this battle.`
                        : 'Linked cards: when two cards in your deck are linked on Wikipedia (one article links to the other), each attacks with +10%.'}
                    </p>
                    {deckNote ? (
                      <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
                        {deckNote}
                      </p>
                    ) : null}
                    <SavedDecks
                      deck={deck}
                      onLoad={(cards, note) => {
                        setDeck(cards.slice(0, 3));
                        setDeckNote(note);
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-4">
                      <p className="flex-1 text-sm text-ink-secondary">
                        Starting HP:{' '}
                        <strong className="text-ink">
                          {deck.reduce((sum, c) => sum + c.def, 0).toLocaleString()}
                        </strong>
                      </p>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={deck.length !== 3 || busy}
                        onClick={() =>
                          void mutate({
                            action: 'submit_deck',
                            cardIds: deck.map((c) => c.userCardId),
                          })
                        }
                      >
                        Lock deck
                      </button>
                    </div>
                  </>
                )}
                <p className="text-xs text-slate-500">
                  {other.deckReady || other.deck.length
                    ? 'Your opponent is ready.'
                    : 'Your opponent is choosing their deck.'}
                </p>
              </section>
            ) : null}
            {['active', 'completed'].includes(view.status) ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  {view.players.map((p) => (
                    <section className="panel p-4" key={p.id}>
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <span className="text-sm text-ink-secondary">
                          {p.id === userId ? 'You' : p.username}
                        </span>
                        <span className="font-mono text-sm text-ink">
                          {p.hp.toLocaleString()} / {p.maxHp.toLocaleString()} HP
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`${p.username} HP`}
                        aria-valuenow={p.hp}
                        aria-valuemin={0}
                        aria-valuemax={p.maxHp}
                        className="h-2 overflow-hidden rounded-full bg-black/40"
                      >
                        <div
                          className="h-full bg-emerald-400 transition-[width]"
                          style={{ width: `${p.maxHp ? (p.hp / p.maxHp) * 100 : 0}%` }}
                        />
                      </div>
                    </section>
                  ))}
                </div>
                {view.status === 'completed' ? (
                  <section
                    className={`panel space-y-4 p-8 text-center ${
                      view.winnerId === userId
                        ? 'bg-gradient-to-b from-amber-500/10 to-transparent'
                        : ''
                    }`}
                  >
                    {view.winnerId === userId ? (
                      <Trophy
                        className="mx-auto h-12 w-12 text-amber-700 dark:text-amber-300"
                        aria-hidden
                      />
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
                          ? view.winnerId
                            ? `${view.winnerId === userId ? 'Your opponent' : 'You'} let the 24-hour turn clock run out.`
                            : 'Nobody attacked before the 24-hour turn clock ran out, so the battle is a draw.'
                          : view.reason === 'ko'
                            ? 'Knockout — no HP remaining.'
                            : 'All cards played. Remaining HP percentage, raw HP, then the last defender decide the winner.'}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {view.players.map((p, i) => (
                        <div key={p.id} className="rounded-xl bg-surface-sunken p-4">
                          <p className="font-semibold text-ink">{p.username}</p>
                          <p className="mt-1 text-amber-700 dark:text-amber-300">
                            {view.practice.includes(p.id)
                              ? 'Practice match: no WikiCoins'
                              : `+${p.isBot ? 0 : battleCoins(view, p.id)} WikiCoins`}
                          </p>
                          <RatingChange result={view.rating} playerId={p.id} />
                          <p className="mt-2 text-xs text-ink-muted">
                            {formatCount(
                              view.history.filter(
                                (h) => h.defenderId === p.id && h.correct === h.total,
                              ).length,
                              'perfect defense',
                            )}{' '}
                            · {formatCount(view.headToHead[i] ?? 0, 'head-to-head win')}
                          </p>
                        </div>
                      ))}
                    </div>
                    <UnratedNote result={view.rating} attacks={view.history.length} />
                    <p className="text-xs text-slate-500">
                      {formatCount(view.history.length, 'turn')} played
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <RematchButton opponent={other} />
                      <Link className="btn-primary" href="/battle">
                        New battle
                      </Link>
                    </div>
                  </section>
                ) : null}
                {view.status === 'completed' ? (
                  <BattleHighlightsPanel view={view} userId={userId} />
                ) : null}
                {view.status === 'completed' ? (
                  <BattleRecap history={view.history} players={view.players} />
                ) : null}
                {view.status === 'active' && !view.pending ? (
                  <section className="panel space-y-4 p-5">
                    <LastTurnSummary view={view} userId={userId} />
                    <h2 className="font-semibold text-ink">
                      {view.turnUserId === userId
                        ? 'Choose an unused card to attack'
                        : `Waiting for ${other.username} to attack…`}
                    </h2>
                    <ul className="grid gap-3 sm:grid-cols-3">
                      {me.deck.map((card) => (
                        <li key={card.copyId}>
                          <button
                            type="button"
                            className="w-full disabled:opacity-40"
                            disabled={
                              busy || view.turnUserId !== userId || me.used.includes(card.copyId)
                            }
                            onClick={() =>
                              void mutate({ action: 'submit_attack', cardId: card.copyId })
                            }
                          >
                            <BattleCardFace card={card} />
                          </button>
                          <p className="mt-2 text-center text-xs text-slate-500">
                            {me.used.includes(card.copyId) ? 'Already used' : 'Available'}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {view.status === 'active' && view.pending ? (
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
                {view.history.length ? (
                  <section className="panel p-5">
                    <h2 className="mb-3 font-semibold text-ink">Turn history</h2>
                    <ol className="space-y-2 text-sm text-ink-muted">
                      {view.history.map((turn, i) => (
                        <li
                          key={i}
                          className="flex flex-wrap gap-x-3 rounded-lg bg-surface-sunken p-3"
                        >
                          <span className="text-slate-500">{i + 1}.</span>
                          <span className="flex-1 text-ink-body">
                            {view.players.find((p) => p.id === turn.attackerId)?.username} ·{' '}
                            {turn.card.title}
                          </span>
                          <span>
                            {turn.correct}/{turn.total} defended
                          </span>
                          {turn.damage > 0 ? (
                            <strong className="font-mono text-red-600 dark:text-red-300">
                              −{turn.damage.toLocaleString()} HP
                            </strong>
                          ) : (
                            <strong className="font-mono text-emerald-700 dark:text-emerald-300">
                              No damage
                            </strong>
                          )}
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
              <p className="text-xs text-slate-500">
                {view.status === 'pending'
                  ? 'An invitation that is not accepted within 24 hours is cancelled.'
                  : 'Each move has 24 hours. A player who lets the clock run out loses; if nobody has attacked yet, the battle is a draw.'}{' '}
                Time for this move ends {new Date(view.expiresAt).toLocaleString()}.
              </p>
            ) : null}
          </>
        ) : null}
        {picker ? (
          <OwnedCardPicker
            battle
            excludedIds={new Set(deck.map((c) => c.userCardId))}
            onClose={() => setPicker(false)}
            onSelect={(card) => {
              setDeck((current) => (current.length < 3 ? [...current, card] : current));
              setDeckNote(null);
              setPicker(false);
            }}
          />
        ) : null}
        {forfeit ? (
          <ModalShell title="Forfeit this battle?" onClose={() => !busy && setForfeit(false)}>
            <p className="text-sm text-ink-secondary">
              {view && view.history.length > 0
                ? `Your opponent wins and receives ${WIKI_BATTLE_WIN_COINS} WikiCoins. You receive nothing.`
                : 'Your opponent wins. No WikiCoins are paid for a battle forfeited before the first attack.'}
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
  // When the clock runs out, record the miss once; the server would too.
  const timedOut = useRef<string | null>(null);
  useEffect(() => {
    if (!defending || !open || !question || seconds !== 0 || busy) return;
    if (timedOut.current === question.id) return;
    timedOut.current = question.id;
    onAnswer(question.id, TIMED_OUT);
  }, [defending, open, question, seconds, busy, onAnswer]);
  return (
    <section className="panel space-y-5 p-6">
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex-1">
          <p className="text-xs uppercase tracking-widest text-blue-700 dark:text-blue-300">
            {defending ? 'Your defense' : `Live: ${defender.username} is answering`}
          </p>
          <h2 className="mt-2 text-xl font-semibold text-ink">{card.title}</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Up to {battleAttack(card).toLocaleString()} damage{card.linked ? ' (linked +10%)' : ''}{' '}
            · {pending.total} {pending.total === 1 ? 'question' : 'questions'}, {limit} seconds each
          </p>
        </div>
        {question ? (
          <span className="rounded-full bg-blue-500/10 px-3 py-1 text-xs text-blue-700 dark:text-blue-300">
            Question {shown + 1}/{pending.total}
          </span>
        ) : null}
        {open ? (
          <div
            role="timer"
            aria-label={`${formatCount(seconds ?? limit, 'second')} remaining`}
            className={`rounded-xl px-4 py-2 font-mono text-2xl font-bold ${(seconds ?? limit) <= 5 ? 'bg-red-500/15 text-red-600 dark:text-red-300' : 'bg-blue-500/10 text-blue-700 dark:text-blue-300'}`}
          >
            {seconds ?? limit}s
          </div>
        ) : null}
      </div>
      {question ? (
        <>
          <p className="text-lg text-ink">{question.prompt}</p>
          <QuizOptions
            options={question.options}
            chosen={answered && answered.submitted >= 0 ? answered.submitted : null}
            correct={answered?.correctOption}
            disabled={!defending || busy || !!answered || seconds === 0}
            onAnswer={(answer) => onAnswer(question.id, answer)}
          />
        </>
      ) : (
        <p className="text-ink-muted">
          {defending
            ? `Each question appears when you open it, and you have ${limit} seconds to answer. Wrong or late answers add to the damage.`
            : `Waiting for ${defender.username} to start defending.`}
        </p>
      )}
      {answered ? (
        <p
          role="status"
          className={
            answered.submitted === answered.correctOption
              ? 'text-emerald-700 dark:text-emerald-300'
              : 'text-red-600 dark:text-red-300'
          }
        >
          {answered.submitted === answered.correctOption
            ? 'Correct — attack blocked for this question.'
            : answered.submitted === TIMED_OUT
              ? 'Time’s up — this question counts as a miss.'
              : 'Incorrect — this answer increases the damage.'}
        </p>
      ) : null}
      {answered && question ? (
        <FactExplanation
          card={card}
          answer={question.options[answered.correctOption] ?? ''}
          explanation={explanation}
        />
      ) : null}
      {defending && !open ? (
        <button type="button" className="btn-primary" disabled={busy} onClick={onOpen}>
          {answeredCount === 0 ? 'Start defending' : 'Next question'}
        </button>
      ) : null}
      {!defending ? (
        <p className="text-xs text-slate-500">
          {answeredCount}/{pending.total} answers recorded. The turn resolves after the final
          answer.
        </p>
      ) : null}
    </section>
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
  const attacker = last.attackerId === userId ? 'You' : name(last.attackerId);
  const defender = last.defenderId === userId ? 'You' : name(last.defenderId);
  const outcome = last.damage > 0 ? `${last.damage.toLocaleString()} HP lost` : 'no damage';
  return (
    <p className="text-sm text-ink-body">
      Last turn: {attacker} attacked with {last.card.title}. {defender} defended {last.correct}/
      {last.total}, {outcome}.
    </p>
  );
}
