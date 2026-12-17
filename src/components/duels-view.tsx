'use client';

/**
 * components/duels-view.tsx
 * ---------------------------------------------------------------------------
 * The 3v3 arena: pick a 3-card deck, face the rival deck, answer each round's
 * rarity-scaled quiz, see the match result.
 *
 * Five stages, one direction - setup → versus → quiz → result - with no way
 * to reach the quiz without a server-issued duel id. Answers are indices
 * only; the key never leaves the server, so inspecting network traffic or
 * component state cannot reveal correct answers.
 *
 * Coins update through `PlayerProvider.refresh()` after resolution rather than
 * local arithmetic, for the same reason the pack screen never computes
 * balances itself.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Bot, Loader2, LogIn, Play, RotateCcw, Search, Skull, Swords, Trophy } from 'lucide-react';

import {
  ApiError,
  errorMessage,
  getDuelAllowance,
  getDuelHistory,
  lookupPlayer,
  startDuel,
  submitDuelAnswers,
  type DuelAllowanceState,
  type DuelCardView,
  type DuelHistoryEntry,
  type DuelMatchResult,
  type DuelSubmitResult,
} from '@/lib/api-client';
import { getWholeCollection } from '@/lib/whole-collection';
import type { DisplayCard } from '@/lib/card-types';
import { DECK_SIZE, questionsForRarity } from '@/lib/duels';
import { formatWikicoins } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { RarityBadge } from './rarity-badge';
import { WikicoinIcon } from './wikicoin-icon';

type Stage =
  | { name: 'setup' }
  | { name: 'versus'; match: DuelMatchResult }
  | { name: 'quiz'; match: DuelMatchResult }
  | { name: 'result'; match: DuelMatchResult; result: DuelSubmitResult };

export function DuelsView() {
  const { data: session, status } = useSession();
  const { refresh: refreshPlayer } = usePlayer();
  const { notify } = useToast();
  const searchParams = useSearchParams();

  const [stage, setStage] = useState<Stage>({ name: 'setup' });
  const [collection, setCollection] = useState<DisplayCard[]>([]);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [deckIds, setDeckIds] = useState<string[]>([]);
  const [opponentTab, setOpponentTab] = useState<'bot' | 'player'>('bot');
  const [rivalName, setRivalName] = useState('');
  const [rival, setRival] = useState<{ id: string; username: string; isSelf: boolean } | null>(
    null,
  );
  const [lookingUp, setLookingUp] = useState(false);
  const [allowance, setAllowance] = useState<(DuelAllowanceState & { pro: boolean }) | null>(null);
  const [history, setHistory] = useState<DuelHistoryEntry[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSignedIn = Boolean(session?.user);

  const loadSetup = useCallback(async () => {
    setCollectionLoading(true);
    setError(null);
    try {
      const [inventory, duelAllowance, duelHistory] = await Promise.all([
        getWholeCollection(),
        getDuelAllowance(),
        getDuelHistory(10),
      ]);
      // Duel decks name cards, not copies: list each card once.
      const seen = new Set<string>();
      const cards = inventory.filter((card) => {
        if (seen.has(card.id)) return false;
        seen.add(card.id);
        return true;
      });
      setCollection(cards);
      setDeckIds((current) => current.filter((id) => seen.has(id)).slice(0, DECK_SIZE));
      setAllowance(duelAllowance);
      setHistory(duelHistory.duels);
    } catch (cause) {
      const message = errorMessage(cause, 'Could not load your collection.');
      setError(message);
      notify(message);
    } finally {
      setCollectionLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (status === 'authenticated') void loadSetup();
  }, [status, loadSetup]);

  // Duel invitations deep-link here as `/duels?rival=<username>`: prefill,
  // switch tabs and look them up. Runs once per param value.
  const invitedRival = searchParams.get('rival')?.trim() || null;
  const lookedUpRival = useRef<string | null>(null);

  function toggleDeckCard(id: string) {
    setDeckIds((current) => {
      if (current.includes(id)) return current.filter((entry) => entry !== id);
      if (current.length >= DECK_SIZE) return current;
      return [...current, id];
    });
  }

  const handleLookup = useCallback(
    async (overrideName?: string) => {
      const name = (overrideName ?? rivalName).trim();
      if (!name) return;
      setLookingUp(true);
      setRival(null);
      setError(null);
      try {
        const found = await lookupPlayer(name);
        if (found.isSelf) {
          setError('You cannot challenge yourself.');
          return;
        }
        setRival(found);
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) {
          setError(`No player found for "${name}". Check the spelling.`);
          return;
        }
        const message = errorMessage(cause, 'Could not find that player.');
        setError(message);
        notify(message);
      } finally {
        setLookingUp(false);
      }
    },
    [rivalName, notify],
  );

  useEffect(() => {
    if (invitedRival && status === 'authenticated' && lookedUpRival.current !== invitedRival) {
      lookedUpRival.current = invitedRival;
      setRivalName(invitedRival);
      setOpponentTab('player');
      void handleLookup(invitedRival);
    }
  }, [invitedRival, status, handleLookup]);

  const handleStart = useCallback(async () => {
    if (deckIds.length !== DECK_SIZE) {
      setError(`Choose exactly ${DECK_SIZE} different cards for your deck.`);
      return;
    }
    const opponent =
      opponentTab === 'bot'
        ? { type: 'bot' as const }
        : rival
          ? { type: 'player' as const, userId: rival.id }
          : null;
    if (!opponent) {
      setError('Find a player first, or choose a bot opponent.');
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const match = await startDuel(
        [deckIds[0] ?? '', deckIds[1] ?? '', deckIds[2] ?? ''],
        opponent,
      );
      setStage({ name: 'versus', match });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 429) {
        setError(`${cause.message} Upgrade to PRO for 20 duels a day.`);
        // Refresh the allowance display without spending anything.
        try {
          setAllowance(await getDuelAllowance());
        } catch {
          // Non-fatal: the error above already explains the situation.
        }
        return;
      }
      const message = errorMessage(cause, 'Could not start the duel.');
      setError(message);
      notify(message);
    } finally {
      setStarting(false);
    }
  }, [deckIds, opponentTab, rival, notify]);

  const handleSubmitQuiz = useCallback(
    async (answers: number[][]) => {
      if (stage.name !== 'quiz') return;
      const duelId = stage.match.duelId;
      try {
        const result = await submitDuelAnswers(duelId, answers);
        await refreshPlayer();
        notify(
          result.winner === 'challenger'
            ? `Victory! +${formatWikicoins(result.rewards?.challengerGranted ?? 0)}.`
            : result.winner === 'draw'
              ? 'Draw. Both players receive the draw reward.'
              : 'You lost this duel.',
          result.winner === 'challenger' ? 'success' : 'info',
        );
        setStage({ name: 'result', match: stage.match, result });
        // History will include the new row next time setup loads.
        try {
          setHistory((await getDuelHistory(10)).duels);
        } catch {
          // Non-fatal.
        }
      } catch (cause) {
        const message = errorMessage(cause, 'Could not submit your answers.');
        setError(message);
        notify(message);
      }
    },
    [stage, refreshPlayer, notify],
  );

  const handleRematch = useCallback(() => {
    setStage({ name: 'setup' });
    setError(null);
    void loadSetup();
  }, [loadSetup]);

  // ---------------------------------------------------------------- signed out
  if (status === 'loading') {
    return (
      <div className="panel flex h-40 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-12 text-center">
        <Swords className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to duel</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-ink-muted">
            Choose three cards to battle a bot or another player.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/login?callbackUrl=/duels" className="btn-primary">
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
          <Link href="/register" className="btn-ghost">
            Create an account
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {stage.name === 'setup' && (
        <SetupStage
          collection={collection}
          collectionLoading={collectionLoading}
          deckIds={deckIds}
          onToggle={toggleDeckCard}
          opponentTab={opponentTab}
          onTab={setOpponentTab}
          rivalName={rivalName}
          onRivalName={setRivalName}
          rival={rival}
          lookingUp={lookingUp}
          onLookup={() => void handleLookup()}
          allowance={allowance}
          starting={starting}
          error={error}
          onStart={() => void handleStart()}
        />
      )}

      {stage.name === 'versus' && (
        <VersusStage
          match={stage.match}
          onBegin={() => setStage({ name: 'quiz', match: stage.match })}
          onCancel={handleRematch}
        />
      )}

      {stage.name === 'quiz' && <QuizStage match={stage.match} onSubmit={handleSubmitQuiz} />}

      {stage.name === 'result' && (
        <ResultStage match={stage.match} result={stage.result} onRematch={handleRematch} />
      )}

      {error && stage.name !== 'setup' ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {stage.name !== 'quiz' && <HistoryList history={history} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Setup: 3-slot deck picker + opponent picker
// ---------------------------------------------------------------------------

function SetupStage(props: {
  collection: DisplayCard[];
  collectionLoading: boolean;
  deckIds: string[];
  onToggle: (id: string) => void;
  opponentTab: 'bot' | 'player';
  onTab: (tab: 'bot' | 'player') => void;
  rivalName: string;
  onRivalName: (name: string) => void;
  rival: { id: string; username: string } | null;
  lookingUp: boolean;
  onLookup: () => void;
  allowance: (DuelAllowanceState & { pro: boolean }) | null;
  starting: boolean;
  error: string | null;
  onStart: () => void;
}) {
  const {
    collection,
    collectionLoading,
    deckIds,
    onToggle,
    opponentTab,
    onTab,
    rivalName,
    onRivalName,
    rival,
    lookingUp,
    onLookup,
    allowance,
    starting,
    error,
    onStart,
  } = props;

  const canStart =
    deckIds.length === DECK_SIZE && !starting && (opponentTab === 'bot' || rival !== null);

  return (
    <div className="space-y-6">
      {allowance ? (
        <p className="flex items-center gap-2 text-sm text-ink-muted">
          <Swords className="h-4 w-4 text-slate-500" aria-hidden />
          <span>
            <span className="font-mono tabular-nums text-ink">
              {Math.max(0, allowance.limit - allowance.used)}/{allowance.limit}
            </span>{' '}
            duels left today
            {!allowance.pro && allowance.used >= allowance.limit ? (
              <>
                {' '}
                ·{' '}
                <Link
                  href="/pro"
                  className="text-amber-700 underline underline-offset-2 dark:text-amber-300"
                >
                  PRO gets 20
                </Link>
              </>
            ) : null}
          </span>
        </p>
      ) : null}

      <section aria-labelledby="pick-deck">
        <h2 id="pick-deck" className="mb-3 text-base font-semibold text-ink">
          1. Choose three cards
        </h2>
        <DeckSlots deckIds={deckIds} collection={collection} />
        {collectionLoading ? (
          <div className="panel flex h-32 items-center justify-center" aria-busy="true">
            <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
            <span className="sr-only">Loading your collection</span>
          </div>
        ) : collection.length === 0 ? (
          <div className="panel p-6 text-center text-sm text-ink-muted">
            Your collection is empty.{' '}
            <Link href="/pack" className="text-blue-400 underline underline-offset-2">
              Open a pack first
            </Link>
            .
          </div>
        ) : (
          <ul className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
            {collection.map((card) => {
              const slot = deckIds.indexOf(card.id);
              const selected = slot >= 0;
              return (
                <li key={card.id}>
                  <button
                    type="button"
                    onClick={() => onToggle(card.id)}
                    aria-pressed={selected}
                    className={cn(
                      'w-full rounded-xl border p-2 text-left transition-colors',
                      selected
                        ? 'border-blue-400 bg-blue-500/10 ring-1 ring-blue-400'
                        : 'bg-surface-raised/60 border-surface-border hover:border-slate-500',
                    )}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className="block truncate text-xs font-semibold text-ink">
                        {card.displayTitle}
                      </span>
                      {selected ? (
                        <span className="shrink-0 rounded-full bg-blue-500 px-1.5 py-px font-mono text-[10px] font-bold text-white">
                          {slot + 1}
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums text-ink-muted">
                      <span>
                        {card.atk} ATK · {card.def} DEF
                      </span>
                      <RarityBadge rarity={card.rarity} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="pick-opponent">
        <h2 id="pick-opponent" className="mb-3 text-base font-semibold text-ink">
          2. Choose your opponent
        </h2>
        <div className="panel space-y-4 p-4">
          <div className="flex gap-2" role="tablist" aria-label="Opponent type">
            <button
              type="button"
              role="tab"
              aria-selected={opponentTab === 'bot'}
              onClick={() => onTab('bot')}
              className={cn(
                'inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm transition-colors',
                opponentTab === 'bot'
                  ? 'bg-surface-raised text-ink ring-1 ring-surface-border'
                  : 'hover:bg-surface-raised/60 text-ink-muted hover:text-ink-body',
              )}
            >
              <Bot className="h-4 w-4" aria-hidden />
              Bot deck
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={opponentTab === 'player'}
              onClick={() => onTab('player')}
              className={cn(
                'inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm transition-colors',
                opponentTab === 'player'
                  ? 'bg-surface-raised text-ink ring-1 ring-surface-border'
                  : 'hover:bg-surface-raised/60 text-ink-muted hover:text-ink-body',
              )}
            >
              <Search className="h-4 w-4" aria-hidden />
              Challenge a player
            </button>
          </div>

          {opponentTab === 'bot' ? (
            <p className="text-xs text-slate-500">
              The house fields a random 3-card deck from the catalogue. No stakes for anyone else;
              rewards are awarded.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={rivalName}
                  onChange={(event) => onRivalName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') onLookup();
                  }}
                  placeholder="Player username…"
                  aria-label="Player username"
                  className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <button type="button" onClick={onLookup} disabled={lookingUp} className="btn-ghost">
                  {lookingUp ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <Search className="h-4 w-4" aria-hidden />
                  )}
                  Find
                </button>
              </div>
              {rival ? (
                <p className="text-xs text-green-700 dark:text-green-300">
                  Found <span className="font-semibold">{rival.username}</span> - they will field
                  their 3 strongest cards.
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  Your opponent uses their three strongest cards. You can review them before the
                  quiz.
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      <button
        type="button"
        onClick={onStart}
        disabled={!canStart}
        className="btn-primary w-full sm:w-auto"
      >
        {starting ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <Play className="h-4 w-4" aria-hidden />
        )}
        {starting ? 'Opening duel…' : `Start 3v3 duel (${deckIds.length}/${DECK_SIZE})`}
      </button>
    </div>
  );
}

/** The three deck slots in pick order, with rarity question counts. */
function DeckSlots({ deckIds, collection }: { deckIds: string[]; collection: DisplayCard[] }) {
  const byId = new Map(collection.map((card) => [card.id, card]));
  return (
    <ol className="mb-3 grid grid-cols-3 gap-2" aria-label="Your deck">
      {[0, 1, 2].map((slot) => {
        const card = deckIds[slot] ? byId.get(deckIds[slot] ?? '') : undefined;
        return (
          <li
            key={slot}
            className={cn(
              'rounded-xl border px-2 py-2 text-center',
              card
                ? 'border-blue-400/60 bg-blue-500/10'
                : 'border-dashed border-surface-border text-slate-600',
            )}
          >
            <p className="font-mono text-[10px] uppercase tabular-nums tracking-wider">
              Card {slot + 1}
            </p>
            {card ? (
              <>
                <p className="mt-0.5 truncate text-xs font-semibold text-ink">
                  {card.displayTitle}
                </p>
                <p className="mt-0.5 font-mono text-[10px] tabular-nums text-ink-muted">
                  {questionsForRarity(card.rarity)} question
                  {questionsForRarity(card.rarity) === 1 ? '' : 's'}
                </p>
              </>
            ) : (
              <p className="mt-0.5 text-xs">Empty</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Versus screen: the three round pairings
// ---------------------------------------------------------------------------

function VersusStage({
  match,
  onBegin,
  onCancel,
}: {
  match: DuelMatchResult;
  onBegin: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-6">
      <ol className="space-y-4">
        {match.rounds.map((round, index) => (
          <li key={index} className="panel space-y-3 p-4">
            <h2 className="flex items-center justify-between text-sm font-semibold text-ink">
              <span>Round {index + 1}</span>
              <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700 ring-1 ring-inset ring-violet-500/40 dark:text-violet-300">
                {round.questionCount} question{round.questionCount === 1 ? '' : 's'} ·{' '}
                {round.challenger.rarityLabel}
              </span>
            </h2>
            <div className="grid items-stretch gap-3 sm:grid-cols-[1fr_auto_1fr]">
              <MiniCard view={round.challenger} />
              <div className="flex items-center justify-center">
                <span
                  aria-hidden
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-red-500 to-orange-600 text-xs font-black italic text-white shadow-card"
                >
                  VS
                </span>
              </div>
              <MiniCard view={round.opponent} />
            </div>
            <StatCompare challenger={round.challenger} opponent={round.opponent} />
          </li>
        ))}
      </ol>

      <p className="text-center text-xs text-slate-500">
        {match.isBot
          ? 'Bot deck - each round’s quiz boosts that card’s attack by 20% per correct answer.'
          : 'Opponent’s deck - each round’s quiz boosts that card’s attack by 20% per correct answer.'}
      </p>

      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" onClick={onCancel} className="btn-ghost">
          Back
        </button>
        <button type="button" onClick={onBegin} className="btn-primary">
          Take the quizzes
        </button>
      </div>
    </div>
  );
}

function MiniCard({ view }: { view: DuelCardView }) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-surface-sunken px-2.5 py-2 ring-1 ring-surface-border">
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-semibold text-ink">{view.displayTitle}</p>
        <p className="font-mono text-[11px] tabular-nums text-ink-muted">
          {view.atk} ATK · {view.def} DEF
        </p>
      </div>
      <RarityBadge rarity={view.rarity} />
    </div>
  );
}

/** Side-by-side stat bars so the matchup reads at a glance. */
function StatCompare({
  challenger,
  opponent,
}: {
  challenger: DuelCardView;
  opponent: DuelCardView;
}) {
  const rows = [
    { label: 'ATK', left: challenger.atk, right: opponent.atk },
    { label: 'DEF', left: challenger.def, right: opponent.def },
  ];
  return (
    <div className="space-y-2">
      {rows.map((row) => {
        const total = Math.max(1, row.left + row.right);
        const leftPct = Math.round((row.left / total) * 100);
        return (
          <div key={row.label}>
            <div className="mb-1 flex items-center justify-between font-mono text-xs tabular-nums">
              <span className="text-blue-700 dark:text-blue-300">{row.left}</span>
              <span className="text-slate-500">{row.label}</span>
              <span className="text-red-700 dark:text-red-300">{row.right}</span>
            </div>
            <div
              className="flex h-2 overflow-hidden rounded-full bg-surface-sunken"
              role="img"
              aria-label={`${row.label}: you ${row.left}, rival ${row.right}`}
            >
              <div className="bg-blue-500" style={{ width: `${leftPct}%` }} />
              <div className="flex-1 bg-red-500/70" />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Quiz stage: one round at a time
// ---------------------------------------------------------------------------

function QuizStage({
  match,
  onSubmit,
}: {
  match: DuelMatchResult;
  onSubmit: (answers: number[][]) => Promise<void>;
}) {
  const [roundIndex, setRoundIndex] = useState(0);
  const [answers, setAnswers] = useState<number[][]>(match.rounds.map(() => []));
  const [submitting, setSubmitting] = useState(false);

  const round = match.rounds[roundIndex];
  if (!round) return null;
  const roundAnswers = answers[roundIndex] ?? [];
  const allAnswered = round.quiz.every((_, index) => roundAnswers[index] !== undefined);
  const isLast = roundIndex === match.rounds.length - 1;

  function answer(questionIndex: number, optionIndex: number) {
    setAnswers((prev) => {
      const next = prev.map((row) => [...row]);
      const row = next[roundIndex];
      if (row) row[questionIndex] = optionIndex;
      return next;
    });
  }

  function next() {
    if (!allAnswered) return;
    if (isLast) {
      setSubmitting(true);
      // On success the result screen replaces this one; on a failed submit
      // the button must come back so the player can try again.
      void onSubmit(answers).finally(() => setSubmitting(false));
      return;
    }
    setRoundIndex(roundIndex + 1);
    window.scrollTo({ top: 0 });
  }

  return (
    <div className="space-y-5">
      <div className="panel space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink">
            Round {roundIndex + 1} of {match.rounds.length}
          </h2>
          <span className="font-mono text-xs tabular-nums text-ink-muted">
            {round.quiz.length} question{round.quiz.length === 1 ? '' : 's'} ·{' '}
            {round.challenger.rarityLabel}
          </span>
        </div>
        <div className="grid items-stretch gap-3 sm:grid-cols-[1fr_auto_1fr]">
          <MiniCard view={round.challenger} />
          <div className="flex items-center justify-center">
            <span
              aria-hidden
              className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-red-500 to-orange-600 text-[10px] font-black italic text-white"
            >
              VS
            </span>
          </div>
          <MiniCard view={round.opponent} />
        </div>
        {/* Round progress dots */}
        <div className="flex justify-center gap-1.5" aria-hidden>
          {match.rounds.map((_, index) => (
            <span
              key={index}
              className={cn(
                'h-1.5 w-6 rounded-full',
                index < roundIndex
                  ? 'bg-green-500'
                  : index === roundIndex
                    ? 'bg-blue-500'
                    : 'bg-surface-border',
              )}
            />
          ))}
        </div>
      </div>

      <p className="text-center text-sm text-ink-muted">
        Each correct answer boosts this card’s attack by 20% and adds 10 score points. Choose
        carefully - one shot each.
      </p>

      {round.quiz.map((question, index) => (
        <fieldset key={question.id} className="panel p-4">
          <legend className="px-1 text-sm font-semibold text-ink">
            <span className="mr-2 font-mono tabular-nums text-slate-500">
              Q{index + 1}/{round.quiz.length}
            </span>
            {question.prompt}
          </legend>
          <div className="mt-3 space-y-2">
            {question.options.map((option, optionIndex) => {
              const checked = roundAnswers[index] === optionIndex;
              return (
                <label
                  key={optionIndex}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors',
                    checked
                      ? 'border-blue-400 bg-blue-500/10 text-blue-900 dark:text-white'
                      : 'border-surface-border text-ink-secondary hover:border-slate-500',
                  )}
                >
                  <input
                    type="radio"
                    name={`${match.duelId}-r${roundIndex}-${question.id}`}
                    checked={checked}
                    onChange={() => answer(index, optionIndex)}
                    className="h-4 w-4 accent-blue-500"
                  />
                  {option}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}

      <div className="flex justify-center gap-2">
        {roundIndex > 0 ? (
          <button
            type="button"
            onClick={() => setRoundIndex(roundIndex - 1)}
            className="btn-ghost"
            disabled={submitting}
          >
            Previous round
          </button>
        ) : null}
        <button
          type="button"
          onClick={next}
          disabled={!allAnswered || submitting}
          className="btn-primary"
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Swords className="h-4 w-4" aria-hidden />
          )}
          {submitting
            ? 'Resolving…'
            : isLast
              ? 'Submit answers'
              : `Next round (${roundIndex + 2}/${match.rounds.length})`}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Result stage: totals + per-round breakdown
// ---------------------------------------------------------------------------

function ResultStage({
  match,
  result,
  onRematch,
}: {
  match: DuelMatchResult;
  result: DuelSubmitResult;
  onRematch: () => void;
}) {
  const won = result.winner === 'challenger';
  const lost = result.winner === 'opponent';
  const granted = result.rewards?.challengerGranted ?? 0;
  const totalQuestions = match.rounds.reduce((sum, round) => sum + round.quiz.length, 0);
  const totalCorrect =
    result.challengerCorrect ??
    result.rounds.reduce((sum, round) => sum + (round.challengerCorrect ?? 0), 0);

  return (
    <div className="space-y-6 text-center">
      <div
        className={cn(
          'panel mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-8',
          won && 'border-green-500/40',
          lost && 'border-red-500/40',
        )}
      >
        {won ? (
          <Trophy className="h-12 w-12 text-amber-400" aria-hidden />
        ) : lost ? (
          <Skull className="h-12 w-12 text-slate-500" aria-hidden />
        ) : (
          <Swords className="h-12 w-12 text-ink-muted" aria-hidden />
        )}
        <h2 className="text-2xl font-bold tracking-tight text-ink">
          {won ? 'Victory!' : lost ? 'Defeat' : 'Draw'}
        </h2>
        {result.replayed ? (
          <p className="text-xs text-slate-500">This duel has ended. Here are the results.</p>
        ) : null}

        <p
          className="font-mono text-4xl tabular-nums text-ink"
          aria-label={`Final score ${result.challengerScore} to ${result.opponentScore}`}
        >
          {result.challengerScore}
          <span className="mx-2 text-slate-600">-</span>
          {result.opponentScore}
        </p>

        <p className="text-sm text-ink-muted">
          Trivia: {totalCorrect}/{totalQuestions} correct (+{totalCorrect * 10} bonus points)
        </p>

        <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-300">
          <WikicoinIcon />+{formatWikicoins(granted)}
        </p>
      </div>

      {/* Per-round breakdown */}
      <div className="panel mx-auto max-w-2xl space-y-2 p-4 text-left">
        <h3 className="text-sm font-semibold text-ink">Round by round</h3>
        <ul className="divide-y divide-surface-border">
          {match.rounds.map((round, index) => {
            const scored = result.rounds[index];
            return (
              <li key={index} className="flex items-center gap-3 py-2 text-sm">
                <span className="w-14 shrink-0 font-mono text-xs tabular-nums text-slate-500">
                  R{index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-ink-body">
                  {round.challenger.displayTitle}
                  <span className="text-slate-600"> vs </span>
                  {round.opponent.displayTitle}
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-ink-muted">
                  {scored ? `${scored.challengerScore}-${scored.opponentScore}` : '-'}
                  {scored?.challengerCorrect !== null && scored?.challengerCorrect !== undefined
                    ? ` · ${scored.challengerCorrect}/${round.quiz.length} quiz`
                    : null}
                </span>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" onClick={onRematch} className="btn-primary">
          <RotateCcw className="h-4 w-4" aria-hidden />
          Duel again
        </button>
        <Link href="/collection" className="btn-ghost">
          View collection
        </Link>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

function HistoryList({ history }: { history: DuelHistoryEntry[] }) {
  if (history.length === 0) return null;
  return (
    <section aria-labelledby="duel-history">
      <h2 id="duel-history" className="mb-3 text-base font-semibold text-ink">
        Recent duels
      </h2>
      <ul className="space-y-2">
        {history.map((entry) => (
          <li key={entry.id} className="panel space-y-1.5 px-4 py-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <OutcomeBadge entry={entry} />
              <span className="min-w-0 flex-1 truncate text-ink-secondary">
                {entry.challengerCard?.displayTitle ?? '?'}
                <span className="text-slate-600"> vs </span>
                {entry.isBot ? 'Bot deck' : entry.opponent}
                {entry.opponentCard ? (
                  <span className="text-slate-500"> ({entry.opponentCard.displayTitle})</span>
                ) : null}
              </span>
              {entry.status === 'COMPLETED' ? (
                <span className="font-mono tabular-nums text-ink-muted">
                  {entry.challengerScore}-{entry.opponentScore}
                </span>
              ) : (
                <span className="text-xs text-amber-700 dark:text-amber-300">Pending</span>
              )}
            </div>
            {entry.rounds && entry.rounds.length > 0 ? (
              <p className="font-mono text-[11px] tabular-nums text-slate-500">
                {entry.rounds
                  .map((round) => `${round.challengerScore}-${round.opponentScore}`)
                  .join(' · ')}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function OutcomeBadge({ entry }: { entry: DuelHistoryEntry }) {
  if (entry.status !== 'COMPLETED') {
    return (
      <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-700 ring-1 ring-inset ring-amber-500/40 dark:text-amber-300">
        Pending
      </span>
    );
  }
  if (entry.winner === 'challenger') {
    return (
      <span className="rounded-full bg-green-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-green-700 ring-1 ring-inset ring-green-500/40 dark:text-green-300">
        Won
      </span>
    );
  }
  if (entry.winner === 'opponent') {
    return (
      <span className="rounded-full bg-red-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-red-700 ring-1 ring-inset ring-red-500/40 dark:text-red-300">
        Lost
      </span>
    );
  }
  return (
    <span className="rounded-full bg-slate-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary ring-1 ring-inset ring-slate-500/40">
      Draw
    </span>
  );
}
