/**
 * components/shared-recap.tsx
 * ---------------------------------------------------------------------------
 * A player's season recap as other people see it from a shared link
 * (`/recap/<code>`): the summary card and the cards of the season, written
 * about the player rather than to them. Shows only what the player's own
 * recap shows.
 */

import Link from 'next/link';
import { Sparkles } from 'lucide-react';

import { sharedRecapHeading, type SeasonRecap } from '@/lib/season-recap';

import { Snowfall } from './season-recap-story';
import { WikiCard } from './wiki-card';

export function SharedRecap({ recap, signedIn }: { recap: SeasonRecap; signedIn: boolean }) {
  const heading = sharedRecapHeading(recap);
  const stats = [
    ['Cards', recap.totals.cardsCollected],
    ['Articles', recap.totals.uniqueOwned],
    ['Battles won', recap.totals.battlesWon],
    ['World firsts', recap.totals.worldFirsts],
  ] as const;
  const cards = [
    recap.firstCard ? { label: `First card of ${recap.year}`, card: recap.firstCard } : null,
    recap.bestCard && recap.bestCard.id !== recap.firstCard?.id
      ? { label: 'Best pull', card: recap.bestCard }
      : null,
  ].filter((entry) => entry !== null);

  return (
    <article className="relative mx-auto w-full max-w-md overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-500 text-white shadow-[0_30px_80px_-30px_rgba(76,29,149,0.6)]">
      <Snowfall />
      <div className="relative z-10 space-y-6 px-5 py-6 sm:px-7">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/75">
          WikiDecks · {recap.year}
        </p>
        <header className="space-y-1">
          <h1 className="text-3xl font-black leading-tight tracking-tight">{heading}</h1>
          <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-200">
            <Sparkles className="h-4 w-4" aria-hidden />
            {recap.persona.title}
          </p>
        </header>

        <dl className="grid grid-cols-2 gap-3">
          {stats.map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl bg-white/10 px-3 py-2 ring-1 ring-inset ring-white/20"
            >
              <dt className="text-[11px] font-medium uppercase tracking-wide text-white/70">
                {label}
              </dt>
              <dd className="text-xl font-black tabular-nums">{value.toLocaleString('en-US')}</dd>
            </div>
          ))}
        </dl>
        {recap.favouriteCategory ? (
          <p className="text-sm text-white/80">
            Favorite corner:{' '}
            <span className="font-semibold text-white">{recap.favouriteCategory}</span>
          </p>
        ) : null}

        {cards.length > 0 ? (
          <div className="flex justify-center gap-4">
            {cards.map(({ label, card }) => (
              <figure key={label} className="flex w-36 flex-col items-center gap-2 sm:w-40">
                <figcaption className="text-[11px] font-bold uppercase tracking-[0.15em] text-white/75">
                  {label}
                </figcaption>
                <div className="pointer-events-none w-full drop-shadow-2xl">
                  <WikiCard card={card} interactive={false} skipArticleFetch />
                </div>
              </figure>
            ))}
          </div>
        ) : null}

        <div className="flex flex-col gap-2 pt-1">
          {signedIn ? (
            <Link
              href="/recap"
              className="inline-flex items-center justify-center rounded-full bg-white px-5 py-3 text-sm font-bold text-indigo-700 shadow-lg transition hover:bg-indigo-50"
            >
              See your own season
            </Link>
          ) : (
            <>
              <Link
                href="/register"
                className="inline-flex items-center justify-center rounded-full bg-white px-5 py-3 text-sm font-bold text-indigo-700 shadow-lg transition hover:bg-indigo-50"
              >
                Start your own collection
              </Link>
              <Link
                href="/catalog"
                className="inline-flex items-center justify-center rounded-full bg-white/15 px-5 py-2.5 text-sm font-semibold transition hover:bg-white/25"
              >
                Browse the cards
              </Link>
            </>
          )}
        </div>
        <p className="text-center text-xs text-white/70">
          Every WikiDecks card is a Wikipedia article.
        </p>
      </div>
    </article>
  );
}
