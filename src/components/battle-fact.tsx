'use client';

import { Check, X } from 'lucide-react';

import { formatCount } from '@/lib/format';
import { articleFactUrl, type BattleCard, type BattleTurn } from '@/lib/wiki-battle';

type LinkCard = Pick<BattleCard, 'title' | 'wikiTitle'>;

/** A link to the article that scrolls to the answer. */
export function FactLink({ card, answer }: { card: LinkCard; answer: string }) {
  return (
    <a
      className="text-sm font-medium text-ink-accent hover:underline"
      href={articleFactUrl(card, answer)}
      target="_blank"
      rel="noopener noreferrer"
    >
      Read about it on Wikipedia →
    </a>
  );
}

/** Shown right after a question is answered: why, and where to read more. */
export function FactExplanation({
  card,
  answer,
  explanation,
}: {
  card: LinkCard;
  answer: string;
  explanation?: string | null;
}) {
  return (
    <div className="space-y-2 rounded-lg bg-surface-sunken p-3">
      {explanation ? <p className="text-sm text-ink-secondary">{explanation}</p> : null}
      <FactLink card={card} answer={answer} />
    </div>
  );
}

/** Every answered question of a finished battle, card by card. */
export function BattleRecap({
  history,
  players,
}: {
  history: ReadonlyArray<Omit<BattleTurn, 'card'> & { card: LinkCard & { copyId: string } }>;
  players: ReadonlyArray<{ id: string; username: string }>;
}) {
  const turns = history.filter((turn) => turn.review && turn.review.length > 0);
  if (turns.length === 0) return null;
  const name = (id: string) => players.find((p) => p.id === id)?.username ?? 'Player';
  return (
    <section className="panel space-y-4 p-5 text-left" aria-labelledby="battle-recap">
      <div>
        <h2 id="battle-recap" className="font-semibold text-ink">
          What this battle asked
        </h2>
      </div>
      <ol className="space-y-4">
        {turns.map((turn, i) => (
          <li key={`${turn.card.copyId}-${i}`} className="space-y-2">
            <p className="text-xs uppercase tracking-widest text-ink-muted">
              {turn.card.title} · {name(turn.defenderId)} defended
            </p>
            <ul className="space-y-3">
              {turn.review!.map((q, j) => (
                <li key={j} className="rounded-lg bg-surface-sunken p-3">
                  <p className="text-sm text-ink">{q.prompt}</p>
                  <p
                    className={`mt-1 flex items-center gap-1.5 text-sm ${q.correct ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}
                  >
                    {q.correct ? (
                      <Check className="h-4 w-4 shrink-0" aria-label="Correct" />
                    ) : (
                      <X className="h-4 w-4 shrink-0" aria-label="Incorrect" />
                    )}
                    <span>
                      {q.answer}
                      {!q.correct ? (
                        <span className="text-ink-muted">
                          {' '}
                          · {q.chosen === null ? 'no answer in time' : `answered ${q.chosen}`}
                        </span>
                      ) : null}
                    </span>
                  </p>
                  {q.explanation ? (
                    <p className="mt-1 text-sm text-ink-muted">{q.explanation}</p>
                  ) : null}
                  <div className="mt-1">
                    <FactLink card={turn.card} answer={q.answer} />
                  </div>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}

function whoKnew(right: number, players: number, mine: boolean | null | undefined): string {
  if (right === 0) return 'Nobody knew it';
  if (right === players && players > 2) return 'Everyone knew it';
  if (!mine) return `${right} of ${players} knew it`;
  return right > 1 ? `You and ${formatCount(right - 1, 'other')} knew it` : 'Only you knew it';
}

/** The questions of a finished group game, each with its answer. */
export function PartyRecap({
  questions,
  players,
}: {
  questions: ReadonlyArray<
    LinkCard & {
      prompt: string;
      answer: string;
      explanation: string | null;
      /** How many players got it right; null for a game played before it was noted. */
      right?: number | null;
      /** Whether the reader got it right; null for a game played before it was noted. */
      knew?: boolean | null;
    }
  >;
  players: number;
}) {
  if (questions.length === 0) return null;
  return (
    <section className="panel space-y-4 p-5" aria-labelledby="party-recap">
      <h2 id="party-recap" className="font-semibold text-ink">
        What this game asked
      </h2>
      <ol className="space-y-3">
        {questions.map((q, i) => (
          <li key={i} className="rounded-lg bg-surface-sunken p-3">
            <p className="text-xs uppercase tracking-widest text-ink-muted">{q.title}</p>
            <p className="mt-1 text-sm text-ink">{q.prompt}</p>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-300">
              <Check className="h-4 w-4 shrink-0" aria-label="Answer" />
              <span className="min-w-0 flex-1">{q.answer}</span>
              {q.right == null ? null : (
                <span className="shrink-0 text-xs text-ink-muted">
                  {whoKnew(q.right, players, q.knew)}
                </span>
              )}
            </p>
            {q.explanation ? <p className="mt-1 text-sm text-ink-muted">{q.explanation}</p> : null}
            <div className="mt-1">
              <FactLink card={q} answer={q.answer} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
