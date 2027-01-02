'use client';

/**
 * components/reader-duel.tsx
 * ---------------------------------------------------------------------------
 * A few taps of play for someone who opened a shared card and has never seen
 * the game: two cards, which article gets more readers? No account, no
 * request, no reward (rules in `lib/reader-rounds.ts`).
 */

import { useEffect, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { mostRead, type ReaderRound } from '@/lib/reader-rounds';

import { StartPlayingLink } from './start-playing-link';
import { WikiCard } from './wiki-card';

export function ReaderDuel({ rounds }: { rounds: readonly ReaderRound[] }) {
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const firstCard = useRef<HTMLButtonElement>(null);
  // The "Next round" button is gone after its press: carry on from the new cards.
  useEffect(() => {
    if (index > 0) firstCard.current?.focus({ preventScroll: true });
  }, [index]);
  const round = rounds[index];
  if (!round) return null;

  const answer = mostRead(round);
  const answered = picked !== null;
  const last = index === rounds.length - 1;

  function pick(side: number) {
    if (answered) return;
    setPicked(side);
    if (side === answer) setScore(score + 1);
  }

  return (
    <section
      aria-labelledby="duel-title"
      className="panel mx-auto max-w-2xl px-4 py-6 text-center sm:px-8 sm:py-8"
    >
      <h2 id="duel-title" className="text-xl font-bold tracking-tight text-ink sm:text-2xl">
        Which article gets more readers?
      </h2>
      <p role="status" className="mt-1 text-sm font-semibold text-ink-secondary">
        {!answered
          ? `Round ${index + 1} of ${rounds.length}`
          : last
            ? `You got ${score} out of ${rounds.length}`
            : picked === answer
              ? 'Correct!'
              : 'Not this time'}
      </p>

      <div className="relative mx-auto mt-5 grid max-w-md grid-cols-2 gap-4 sm:gap-8">
        {round.map((card, side) => (
          <div
            key={card.id}
            className={cn(
              'relative min-w-0 rounded-2xl transition duration-200',
              !answered && 'hover:-translate-y-1',
            )}
          >
            <div className={cn('transition-opacity', answered && side !== answer && 'opacity-50')}>
              <WikiCard card={card} interactive={false} action={null} skipArticleFetch />
            </div>
            <button
              ref={side === 0 ? firstCard : undefined}
              type="button"
              onClick={() => pick(side)}
              aria-disabled={answered}
              aria-label={card.displayTitle}
              className={cn(
                'absolute inset-0 z-30 rounded-2xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sky-400',
                answered && 'cursor-default',
              )}
            />
            {/* Absent until the answer, so nothing in the page gives it away. */}
            {answered ? (
              <p
                className={cn(
                  'pointer-events-none absolute inset-x-2 top-[64%] z-40 rounded-xl py-1.5 text-white shadow-lg motion-safe:animate-pop-in',
                  side === answer
                    ? 'bg-emerald-700'
                    : picked === side
                      ? 'bg-red-700'
                      : 'bg-slate-700',
                )}
              >
                <span className="flex items-center justify-center gap-1 text-lg font-bold tabular-nums leading-tight sm:text-xl">
                  {side === answer ? (
                    <Check className="h-5 w-5" aria-hidden />
                  ) : picked === side ? (
                    <X className="h-5 w-5" aria-hidden />
                  ) : null}
                  {formatNumber(card.pageviews)}
                </span>
                <span className="block text-[11px]">views in 30 days</span>
              </p>
            ) : null}
          </div>
        ))}
        {!answered ? (
          <span
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1/2 z-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-pink-600 px-2.5 py-1 text-xs font-bold text-white shadow-lg"
          >
            VS
          </span>
        ) : null}
      </div>

      {/* Keeps its height, so nothing moves under the finger after a tap. */}
      <div className="mt-5 flex min-h-[4.75rem] items-center justify-center">
        {!answered ? (
          <div className="flex gap-1.5" aria-hidden>
            {rounds.map((_, dot) => (
              <span
                key={dot}
                className={cn(
                  'h-1.5 w-6 rounded-full',
                  dot <= index ? 'bg-sky-500' : 'bg-[var(--border2)]',
                )}
              />
            ))}
          </div>
        ) : last ? (
          <StartPlayingLink />
        ) : (
          <button
            type="button"
            className="btn-primary px-8 py-3"
            onClick={() => {
              setIndex(index + 1);
              setPicked(null);
            }}
          >
            Next round
          </button>
        )}
      </div>
    </section>
  );
}
