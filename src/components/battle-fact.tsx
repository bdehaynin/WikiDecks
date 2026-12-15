'use client';

import { Check, X } from 'lucide-react';

import { articleFactUrl, type BattleCard, type BattleTurn } from '@/lib/wiki-battle';

type LinkCard = Pick<BattleCard, 'title' | 'wikiTitle'>;

/** A link to the article that scrolls to the answer. */
export function FactLink({ card, answer }: { card: LinkCard; answer: string }) {
  return (
    <a
      className="text-sm font-medium text-emerald-400 hover:underline"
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
        <p className="text-sm text-ink-muted">
          Every question, its answer, and where to read more.
        </p>
      </div>
      <ol className="space-y-4">
        {turns.map((turn, i) => (
          <li key={`${turn.card.copyId}-${i}`} className="space-y-2">
            <p className="text-xs uppercase tracking-widest text-slate-500">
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
