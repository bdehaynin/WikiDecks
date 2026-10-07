'use client';

/**
 * components/duels-view.tsx
 * ---------------------------------------------------------------------------
 * The PvP arena: pick a card, pick an opponent, answer the quiz, see the result.
 *
 * Four stages, one direction â€” setup â†’ versus â†’ quiz â†’ result â€” with no way
 * to reach the quiz without a server-issued duel id. Answers are indices only;
 * the key never leaves the server, so inspecting network traffic or component
 * state cannot reveal correct answers.
 *
 * Coins update through `PlayerProvider.refresh()` after resolution rather than
 * local arithmetic, for the same reason the pack screen never computes
 * balances itself.
 */

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  Bot,
  Coins,
  Loader2,
  LogIn,
  Play,
  RotateCcw,
  Search,
  Skull,
  Swords,
  Trophy,
} from 'lucide-react';

import {
  ApiError,
  errorMessage,
  getCollection,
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
import type { DisplayCard } from '@/lib/card-types';
import { computePower, RARITY_SLUGS } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { WikiCard } from './wiki-card';
import { RarityBadge } from './rarity-badge';

type Stage =
  | { name: 'setup' }
  | { name: 'versus'; match: DuelMatchResult }
  | { name: 'quiz'; match: DuelMatchResult }
  | { name: 'result'; match: DuelMatchResult; result: DuelSubmitResult };

/** Render a duel card with the full card face. No data is invented: empty
 *  snippet/categories render as absent, and power uses the real formula. */
function asVersusCard(view: DuelCardView): DisplayCard {
  return {
    id: view.id,
    wikiTitle: view.wikiTitle,
    displayTitle: view.displayTitle,
    snippet: '',
    imageUrl: view.imageUrl,
    rarity: view.rarity,
    rarityLabel: view.rarityLabel,
    raritySlug: RARITY_SLUGS[view.rarity],
    atk: view.atk,
    def: view.def,
    power: computePower(view.atk, view.def, view.rarity),
    pageviews: view.pageviews,
    categories: [],
    pageUrl: `https://en.wikipedia.org/wiki/${view.wikiTitle.replace(/ /g, '_')}`,
    isFavorite: false,
    acquiredAt: null,
    degraded: [],
  };
}

export function DuelsView() {
  const { data: session, status } = useSession();
  const { refresh: refreshPlayer } = usePlayer();

  const [stage, setStage] = useState<Stage>({ name: 'setup' });
  const [collection, setCollection] = useState<DisplayCard[]>([]);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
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
        getCollection({ limit: 60 }),
        getDuelAllowance(),
        getDuelHistory(10),
      ]);
      setCollection(inventory.cards);
      setAllowance(duelAllowance);
      setHistory(duelHistory.duels);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not load your collection.'));
    } finally {
      setCollectionLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === 'authenticated') void loadSetup();
  }, [status, loadSetup]);

  const handleLookup = useCallback(async () => {
    const name = rivalName.trim();
    if (!name) return;
    setLookingUp(true);
    setRival(null);
    setError(null);
    try {
      const found = await lookupPlayer(name);
      if (found.isSelf) {
        setError('That is you â€” challenge someone else.');
        return;
      }
      setRival(found);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 404) {
        setError(`No player found for "${name}". Check the spelling.`);
        return;
      }
      setError(errorMessage(cause, 'Lookup failed.'));
    } finally {
      setLookingUp(false);
    }
  }, [rivalName]);

  const handleStart = useCallback(async () => {
    if (!selectedCardId) {
      setError('Choose a card to fight with first.');
      return;
    }
    const opponent =
      opponentTab === 'bot'
        ? { type: 'bot' as const }
        : rival
          ? { type: 'player' as const, userId: rival.id }
          : null;
    if (!opponent) {
      setError('Look up a rival first, or fight the bot deck.');
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const match = await startDuel(selectedCardId, opponent);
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
      setError(errorMessage(cause, 'Could not start the duel.'));
    } finally {
      setStarting(false);
    }
  }, [selectedCardId, opponentTab, rival]);

  const handleSubmitQuiz = useCallback(
    async (answers: number[]) => {
      if (stage.name !== 'quiz') return;
      const duelId = stage.match.duelId;
      try {
        const result = await submitDuelAnswers(duelId, answers);
        await refreshPlayer();
        setStage({ name: 'result', match: stage.match, result });
        // History will include the new row next time setup loads.
        try {
          setHistory((await getDuelHistory(10)).duels);
        } catch {
          // Non-fatal.
        }
      } catch (cause) {
        setError(errorMessage(cause, 'Could not submit your answers.'));
      }
    },
    [stage, refreshPlayer],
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
          <h2 className="text-lg font-semibold text-white">Sign in to duel</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-400">
            Fight the bot deck or challenge other players with cards from your collection.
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
          selectedCardId={selectedCardId}
          onSelect={setSelectedCardId}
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

      {stage.name === 'quiz' && (
        <QuizStage match={stage.match} onSubmit={(answers) => void handleSubmitQuiz(answers)} />
      )}

      {stage.name === 'result' && (
        <ResultStage match={stage.match} result={stage.result} onRematch={handleRematch} />
      )}

      {error && stage.name !== 'setup' ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {stage.name !== 'quiz' && <HistoryList history={history} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Setup: card picker + opponent picker
// ---------------------------------------------------------------------------

function SetupStage(props: {
  collection: DisplayCard[];
  collectionLoading: boolean;
  selectedCardId: string | null;
  onSelect: (id: string) => void;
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
    selectedCardId,
    onSelect,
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
    selectedCardId !== null && !starting && (opponentTab === 'bot' || rival !== null);

  return (
    <div className="space-y-6">
      {allowance ? (
        <p className="flex items-center gap-2 text-sm text-slate-400">
          <Swords className="h-4 w-4 text-slate-500" aria-hidden />
          <span>
            <span className="font-mono tabular-nums text-white">
              {Math.max(0, allowance.limit - allowance.used)}/{allowance.limit}
            </span>{' '}
            duels left today
            {!allowance.pro && allowance.used >= allowance.limit ? (
              <>
                {' '}
                Â·{' '}
                <Link href="/pro" className="text-amber-300 underline underline-offset-2">
                  PRO gets 20
                </Link>
              </>
            ) : null}
          </span>
        </p>
      ) : null}

      <section aria-labelledby="pick-card">
        <h2 id="pick-card" className="mb-3 text-base font-semibold text-white">
          1. Choose your fighter
        </h2>
        {collectionLoading ? (
          <div className="panel flex h-32 items-center justify-center" aria-busy="true">
            <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
            <span className="sr-only">Loading your collection</span>
          </div>
        ) : collection.length === 0 ? (
          <div className="panel p-6 text-center text-sm text-slate-400">
            Your collection is empty.{' '}
            <Link href="/pack" className="text-blue-400 underline underline-offset-2">
              Open a pack first
            </Link>
            .
          </div>
        ) : (
          <ul className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-4">
            {collection.map((card) => {
              const selected = card.id === selectedCardId;
              return (
                <li key={card.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(card.id)}
                    aria-pressed={selected}
                    className={cn(
                      'w-full rounded-xl border p-2 text-left transition-colors',
                      selected
                        ? 'border-blue-400 bg-blue-500/10 ring-1 ring-blue-400'
                        : 'border-surface-border bg-surface-raised/60 hover:border-slate-500',
                    )}
                  >
                    <span className="block truncate text-xs font-semibold text-white">
                      {card.displayTitle}
                    </span>
                    <span className="mt-1 flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-400">
                      <span>
                        {card.atk} ATK Â· {card.def} DEF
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
        <h2 id="pick-opponent" className="mb-3 text-base font-semibold text-white">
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
                  ? 'bg-surface-raised text-white ring-1 ring-surface-border'
                  : 'text-slate-400 hover:bg-surface-raised/60 hover:text-slate-200',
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
                  ? 'bg-surface-raised text-white ring-1 ring-surface-border'
                  : 'text-slate-400 hover:bg-surface-raised/60 hover:text-slate-200',
              )}
            >
              <Search className="h-4 w-4" aria-hidden />
              Challenge a player
            </button>
          </div>

          {opponentTab === 'bot' ? (
            <p className="text-xs text-slate-500">
              The house fields a random card from the catalogue. No stakes for anyone else; rewards
              are minted.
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
                  placeholder="Rival usernameâ€¦"
                  aria-label="Rival username"
                  className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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
                <p className="text-xs text-green-300">
                  Found <span className="font-semibold">{rival.username}</span> â€” they will field
                  their strongest card.
                </p>
              ) : (
                <p className="text-xs text-slate-500">
                  Your rival fields their strongest owned card, shown face-up before the quiz.
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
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
        {starting ? 'Opening duelâ€¦' : 'Start duel'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Versus screen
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
      <div className="grid items-stretch gap-4 sm:grid-cols-[1fr_auto_1fr]">
        <WikiCard card={asVersusCard(match.challenger)} interactive={false} />
        <div className="flex items-center justify-center">
          <span
            aria-hidden
            className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-red-500 to-orange-600 font-black italic text-white shadow-card"
          >
            VS
          </span>
        </div>
        <WikiCard card={asVersusCard(match.opponent)} interactive={false} />
      </div>

      <StatCompare challenger={match.challenger} opponent={match.opponent} />

      <p className="text-center text-xs text-slate-500">
        {match.isBot
          ? 'House deck â€” answer 3 questions to boost your attack.'
          : 'Your rival fields their champion â€” answer 3 questions to boost your attack.'}
      </p>

      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" onClick={onCancel} className="btn-ghost">
          Back
        </button>
        <button type="button" onClick={onBegin} className="btn-primary">
          Take the quiz
        </button>
      </div>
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
    <div className="panel space-y-3 p-4">
      {rows.map((row) => {
        const total = Math.max(1, row.left + row.right);
        const leftPct = Math.round((row.left / total) * 100);
        return (
          <div key={row.label}>
            <div className="mb-1 flex items-center justify-between font-mono text-xs tabular-nums">
              <span className="text-blue-300">{row.left}</span>
              <span className="text-slate-500">{row.label}</span>
              <span className="text-red-300">{row.right}</span>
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
// Quiz stage
// ---------------------------------------------------------------------------

function QuizStage({
  match,
  onSubmit,
}: {
  match: DuelMatchResult;
  onSubmit: (answers: number[]) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);

  const allAnswered = match.quiz.every((question) => answers[question.id] !== undefined);

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!allAnswered || submitting) return;
        setSubmitting(true);
        onSubmit(match.quiz.map((question) => answers[question.id] as number));
      }}
    >
      <p className="text-center text-sm text-slate-400">
        Each correct answer boosts your attack by 20% and adds 10 score points. Choose carefully â€”
        one shot each.
      </p>

      {match.quiz.map((question, index) => (
        <fieldset key={question.id} className="panel p-4">
          <legend className="px-1 text-sm font-semibold text-white">
            <span className="mr-2 font-mono tabular-nums text-slate-500">{index + 1}/3</span>
            {question.prompt}
          </legend>
          <div className="mt-3 space-y-2">
            {question.options.map((option, optionIndex) => {
              const checked = answers[question.id] === optionIndex;
              return (
                <label
                  key={optionIndex}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors',
                    checked
                      ? 'border-blue-400 bg-blue-500/10 text-white'
                      : 'border-surface-border text-slate-300 hover:border-slate-500',
                  )}
                >
                  <input
                    type="radio"
                    name={question.id}
                    checked={checked}
                    onChange={() => setAnswers((prev) => ({ ...prev, [question.id]: optionIndex }))}
                    className="h-4 w-4 accent-blue-500"
                  />
                  {option}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}

      <div className="flex justify-center">
        <button type="submit" disabled={!allAnswered || submitting} className="btn-primary">
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Swords className="h-4 w-4" aria-hidden />
          )}
          {submitting ? 'Resolvingâ€¦' : 'Submit answers & fight'}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Result stage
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
          <Swords className="h-12 w-12 text-slate-400" aria-hidden />
        )}
        <h2 className="text-2xl font-bold tracking-tight text-white">
          {won ? 'Victory!' : lost ? 'Defeat' : 'Draw'}
        </h2>
        {result.replayed ? (
          <p className="text-xs text-slate-500">
            This duel was already resolved â€” showing the stored outcome.
          </p>
        ) : null}

        <p
          className="font-mono text-4xl tabular-nums text-white"
          aria-label={`Final score ${result.challengerScore} to ${result.opponentScore}`}
        >
          {result.challengerScore}
          <span className="mx-2 text-slate-600">â€“</span>
          {result.opponentScore}
        </p>

        {result.challengerCorrect !== undefined ? (
          <p className="text-sm text-slate-400">Quiz: {result.challengerCorrect}/3 correct</p>
        ) : null}

        <p className="flex items-center gap-1.5 text-sm text-amber-300">
          <Coins className="h-4 w-4" aria-hidden />+{formatNumber(granted)} coins
        </p>
      </div>

      <div className="grid items-stretch gap-4 sm:grid-cols-2">
        <WikiCard card={asVersusCard(match.challenger)} interactive={false} />
        <WikiCard card={asVersusCard(match.opponent)} interactive={false} />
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
      <h2 id="duel-history" className="mb-3 text-base font-semibold text-white">
        Recent duels
      </h2>
      <ul className="space-y-2">
        {history.map((entry) => (
          <li
            key={entry.id}
            className="panel flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm"
          >
            <OutcomeBadge entry={entry} />
            <span className="min-w-0 flex-1 truncate text-slate-300">
              {entry.challengerCard?.displayTitle ?? '?'}
              <span className="text-slate-600"> vs </span>
              {entry.isBot ? 'House deck' : entry.opponent}
              {entry.opponentCard ? (
                <span className="text-slate-500"> ({entry.opponentCard.displayTitle})</span>
              ) : null}
            </span>
            {entry.status === 'COMPLETED' ? (
              <span className="font-mono tabular-nums text-slate-400">
                {entry.challengerScore}â€“{entry.opponentScore}
              </span>
            ) : (
              <span className="text-xs text-amber-300">Pending</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function OutcomeBadge({ entry }: { entry: DuelHistoryEntry }) {
  if (entry.status !== 'COMPLETED') {
    return (
      <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300 ring-1 ring-inset ring-amber-500/40">
        Pending
      </span>
    );
  }
  if (entry.winner === 'challenger') {
    return (
      <span className="rounded-full bg-green-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-green-300 ring-1 ring-inset ring-green-500/40">
        Won
      </span>
    );
  }
  if (entry.winner === 'opponent') {
    return (
      <span className="rounded-full bg-red-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-red-300 ring-1 ring-inset ring-red-500/40">
        Lost
      </span>
    );
  }
  return (
    <span className="rounded-full bg-slate-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-300 ring-1 ring-inset ring-slate-500/40">
      Draw
    </span>
  );
}
