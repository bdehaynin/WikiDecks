/**
 * components/card-page-pitch.tsx
 * ---------------------------------------------------------------------------
 * What the game offers, under a shared card: a pack bursting open and the
 * three things players do. Server-rendered; the card art is the landing
 * page's curated set, so it costs no database read.
 */

import Image from 'next/image';
import { ArrowLeftRight, PackageOpen, Swords, type LucideIcon } from 'lucide-react';

import { BOOSTER_REFILL_MS } from '@/lib/boosters';
import type { DisplayCard } from '@/lib/card-types';
import { cn } from '@/lib/cn';
import { STANDARD_BOOSTER_CARD_COUNT } from '@/lib/packs';

import { StartPlayingLink } from './start-playing-link';
import { WikiCard } from './wiki-card';

const PLAY: ReadonlyArray<{ icon: LucideIcon; title: string; text: string }> = [
  {
    icon: PackageOpen,
    title: 'Open packs',
    text: `${STANDARD_BOOSTER_CARD_COUNT} cards each, and a new free pack every ${BOOSTER_REFILL_MS / 60_000} minutes.`,
  },
  {
    icon: Swords,
    title: 'Battle with trivia',
    text: 'Answer questions about the articles to beat other decks.',
  },
  {
    icon: ArrowLeftRight,
    title: 'Trade and bid',
    text: 'Swap duplicates and hunt rare cards at auction.',
  },
];

/** Where each card sits around the pack, back to front. */
const FAN = [
  'left-[4%] top-[17%] -rotate-[16deg]',
  'right-[4%] top-[17%] rotate-[16deg]',
  'left-[17%] top-[5%] -rotate-[7deg]',
  'right-[17%] top-[5%] rotate-[7deg]',
];

export function CardPagePitch({ cards }: { cards: readonly DisplayCard[] }) {
  return (
    <section
      aria-labelledby="pitch-title"
      className="mx-auto grid max-w-5xl items-center gap-8 md:grid-cols-2 md:gap-12"
    >
      <div aria-hidden className="relative mx-auto aspect-[10/9] w-full max-w-md">
        {cards.slice(0, FAN.length).map((card, index) => (
          <div key={card.id} className={cn('absolute w-[36%]', FAN[index])}>
            <WikiCard card={card} interactive={false} action={null} skipArticleFetch />
          </div>
        ))}
        <Image
          src="/img/packs/standard-iridescent-front-small.webp"
          alt=""
          width={400}
          height={684}
          className="absolute bottom-0 left-1/2 z-30 w-[41%] -translate-x-1/2 rounded-md shadow-2xl"
        />
      </div>
      <div className="flex flex-col items-center gap-6 md:items-start">
        <h2
          id="pitch-title"
          className="text-center text-2xl font-bold tracking-tight text-ink sm:text-3xl md:text-left"
        >
          What will you pull first?
        </h2>
        <ul className="w-full max-w-md space-y-4">
          {PLAY.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-ink-accent">
                <Icon className="h-5 w-5" aria-hidden />
              </span>
              <span>
                <span className="block font-semibold text-ink">{title}</span>
                <span className="block text-sm leading-relaxed text-ink-secondary">{text}</span>
              </span>
            </li>
          ))}
        </ul>
        <StartPlayingLink />
      </div>
    </section>
  );
}
