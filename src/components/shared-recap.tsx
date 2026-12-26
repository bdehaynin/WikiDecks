/**
 * components/shared-recap.tsx
 * ---------------------------------------------------------------------------
 * A player's season recap as other people see it from a shared link
 * (`/recap/<code>`): the summary card and the cards of the season, written
 * about the player rather than to them. Shows only what the player's own
 * recap shows. Visitors without an account get no game menus (see
 * `AppShell`), so the page brings a small header and a word on the game.
 */

import Link from 'next/link';
import {
  BookOpen,
  Crown,
  Gavel,
  Globe,
  Handshake,
  Layers,
  Library,
  Swords,
  type LucideIcon,
} from 'lucide-react';

import { sharedRecapHeading, type SeasonRecap } from '@/lib/season-recap';

import { Logo } from './logo';
import { CardHalo, Emblem, SceneBackdrop, Snowfall } from './season-recap-story';
import { WikiCard } from './wiki-card';

type Stat = { label: string; value: number; icon: LucideIcon };

export function SharedRecap({ recap, signedIn }: { recap: SeasonRecap; signedIn: boolean }) {
  const heading = sharedRecapHeading(recap);
  const { totals } = recap;
  // Cards and articles always; the rest only when the player did some.
  const stats: Stat[] = [
    { label: 'Cards', value: totals.cardsCollected, icon: Layers },
    { label: 'Articles', value: totals.uniqueOwned, icon: Library },
    { label: 'World firsts', value: totals.worldFirsts, icon: Globe },
    { label: 'Battles won', value: totals.battlesWon, icon: Swords },
    { label: 'Trades', value: totals.tradesCompleted, icon: Handshake },
    { label: 'Auctions sold', value: totals.auctionsSold, icon: Gavel },
  ].filter((stat, position) => position < 2 || stat.value > 0);
  const cards = [
    recap.firstCard ? { label: `First card of ${recap.year}`, card: recap.firstCard } : null,
    recap.bestCard && recap.bestCard.id !== recap.firstCard?.id
      ? { label: 'Best pull', card: recap.bestCard }
      : null,
  ].filter((entry) => entry !== null);

  return (
    <div className="mx-auto w-full max-w-md space-y-5">
      {!signedIn ? (
        <header className="flex items-center justify-between gap-3 px-1">
          <Logo size={32} />
          <div className="flex items-center gap-2">
            <Link href="/login" className="btn-ghost whitespace-nowrap px-3 py-1.5 text-sm">
              Sign in
            </Link>
            <Link href="/register" className="btn-primary whitespace-nowrap px-3 py-1.5 text-sm">
              Sign up
            </Link>
          </div>
        </header>
      ) : null}

      <article className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-500 text-white shadow-[0_30px_80px_-30px_rgba(76,29,149,0.6)]">
        <SceneBackdrop orbA="bg-fuchsia-400" orbB="bg-sky-400" />
        <Snowfall />
        <span
          aria-hidden
          className="pointer-events-none absolute -right-6 -top-6 select-none text-[8rem] font-black leading-none tracking-tighter text-white/[0.08]"
        >
          {recap.year}
        </span>
        <div className="relative space-y-6 px-5 py-6 sm:px-7">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/75">
            WikiDecks · {recap.year}
          </p>
          <header className="space-y-3 text-center">
            <Emblem className="text-amber-200">
              <Crown aria-hidden />
            </Emblem>
            <h1 className="text-3xl font-black leading-tight tracking-tight [overflow-wrap:anywhere]">
              {heading}
            </h1>
            <p className="inline-flex items-center gap-1.5 rounded-full bg-amber-300/20 px-3 py-1 text-sm font-semibold text-amber-100 ring-1 ring-inset ring-amber-200/40">
              {recap.persona.title}
            </p>
            <p className="text-sm text-white/80">{recap.persona.line}</p>
          </header>

          <dl className="grid grid-cols-2 gap-3">
            {stats.map(({ label, value, icon: Icon }) => (
              <div
                key={label}
                className="flex items-center gap-3 rounded-xl bg-white/10 px-3 py-2.5 ring-1 ring-inset ring-white/20 backdrop-blur-sm"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/15">
                  <Icon className="h-[18px] w-[18px]" aria-hidden />
                </span>
                <div className="min-w-0">
                  <dt className="truncate text-[11px] font-medium uppercase tracking-wide text-white/70">
                    {label}
                  </dt>
                  <dd className="text-xl font-black tabular-nums">
                    {value.toLocaleString('en-US')}
                  </dd>
                </div>
              </div>
            ))}
          </dl>
          {recap.favouriteCategory ? (
            <p className="flex items-center justify-center gap-2 text-sm text-white/80">
              <BookOpen className="h-4 w-4 shrink-0" aria-hidden />
              <span>
                Favorite corner:{' '}
                <span className="font-semibold text-white">{recap.favouriteCategory}</span>
              </span>
            </p>
          ) : null}

          {cards.length > 0 ? (
            <div className="flex justify-center gap-4 pt-2">
              {cards.map(({ label, card }) => (
                <figure key={label} className="flex w-36 flex-col items-center gap-2 sm:w-40">
                  <figcaption className="text-[11px] font-bold uppercase tracking-[0.15em] text-white/75">
                    {label}
                  </figcaption>
                  <div className="relative isolate w-full">
                    <CardHalo rarity={card.rarity} className="h-56 w-56" />
                    <div className="pointer-events-none w-full drop-shadow-2xl">
                      <WikiCard card={card} interactive={false} skipArticleFetch />
                    </div>
                  </div>
                  <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold">
                    {card.rarityLabel}
                  </span>
                </figure>
              ))}
            </div>
          ) : null}

          {signedIn ? (
            <Link
              href="/recap"
              className="flex items-center justify-center rounded-full bg-white px-5 py-3 text-sm font-bold text-indigo-700 shadow-lg transition hover:bg-indigo-50"
            >
              See your own season
            </Link>
          ) : null}
        </div>
      </article>

      {!signedIn ? <AboutWikiDecks /> : null}
    </div>
  );
}

const PITCH: Array<{ icon: LucideIcon; title: string; line: string }> = [
  {
    icon: Layers,
    title: 'Free packs all day',
    line: 'Your packs refill on their own, and every card is a real article, from volcanoes to video games.',
  },
  {
    icon: Swords,
    title: 'Battles of knowledge',
    line: 'Face other players in quiz battles drawn from the cards in your deck.',
  },
  {
    icon: Handshake,
    title: 'Trade and bid',
    line: 'Swap cards with friends and put your rarest pulls up for auction.',
  },
];

/** A word on the game for a visitor, with the way in. */
function AboutWikiDecks() {
  return (
    <section className="panel space-y-4 p-5 sm:p-6" aria-labelledby="about-wikidecks">
      <h2 id="about-wikidecks" className="text-lg font-black tracking-tight">
        Your own season starts with one pack
      </h2>
      <ul className="space-y-3">
        {PITCH.map(({ icon: Icon, title, line }) => (
          <li key={title} className="flex gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-white">
              <Icon className="h-[18px] w-[18px]" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-bold">{title}</p>
              <p className="text-sm text-ink-muted">{line}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2 pt-1 sm:flex-row">
        <Link href="/register" className="btn-primary flex-1 justify-center">
          Start your own collection
        </Link>
        <Link href="/catalog" className="btn-ghost flex-1 justify-center">
          Browse the cards
        </Link>
      </div>
    </section>
  );
}
