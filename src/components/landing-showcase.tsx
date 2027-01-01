/**
 * components/landing-showcase.tsx
 * ---------------------------------------------------------------------------
 * Signed-out marketing content for `/`: a rotating card carousel under the
 * brand mark, the hero headline, and one row per game feature with a small
 * card-based visual. Purely presentational and server-render friendly - the
 * sticky signup form next to it owns the only client boundary (`AuthForm`).
 *
 * Copy stays hyphen-only (no em/en dashes) per house style.
 */

import Link from 'next/link';
import {
  ArrowLeftRight,
  BookOpen,
  Gavel,
  MessageCircle,
  PackageOpen,
  Swords,
  Trophy,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';

import type { DisplayCard } from '@/lib/card-types';
import { cn } from '@/lib/cn';
import { DISCORD_URL } from '@/lib/community';
import { GUEST_PACK_PATH, guestPackUrl } from '@/lib/guest-pack';
import { SELLER } from '@/lib/legal';

import { LandingAuthLink } from './landing-auth-link';
import { EarlyLink } from './early-link';
import { Logo } from './logo';
import { ThemeIconButton } from './theme-provider';
import { WikiCard } from './wiki-card';

/** Rotating strip of catalogue cards across the top of the landing page. */
export function LandingHeroCarousel({ cards }: { cards: readonly DisplayCard[] }) {
  if (cards.length === 0) return null;
  const row = cards.slice(0, 12);

  return (
    <div
      // The cards themselves fade at the edges: a colored veil shows on the page's gradient.
      className="landing-carousel relative isolate overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_4rem,black_calc(100%-4rem),transparent)]"
      role="img"
      aria-label="A rotating showcase of collectible cards"
    >
      <div className="landing-marquee flex w-max gap-4 py-2">
        {row.map((card, index) => (
          <div
            key={card.id}
            className="landing-carousel-card aspect-[5/7] w-[11.5rem] shrink-0 sm:w-[13.8rem] [&>article]:h-full [&>article]:min-h-0 [&>article]:w-full"
          >
            <WikiCard card={card} interactive={false} action={null} priority={index < 4} />
          </div>
        ))}
        {row.map((card) => (
          <div
            key={`repeat-${card.id}`}
            className="landing-carousel-card aspect-[5/7] w-[11.5rem] shrink-0 sm:w-[13.8rem] [&>article]:h-full [&>article]:min-h-0 [&>article]:w-full"
            aria-hidden
          >
            <WikiCard card={card} interactive={false} action={null} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Brand logo above the card showcase, with the theme toggle alongside it. */
export function LandingBrand() {
  return (
    <div className="flex items-center justify-between gap-3">
      <Logo size={40} />
      <ThemeIconButton />
    </div>
  );
}

/** Legal pages and contact address, for the pages without the app's footer. */
export function LandingLegalLinks({ className }: { className?: string }) {
  const link = 'text-ink-secondary hover:text-ink-accent';
  return (
    <nav aria-label="Legal" className={cn('flex flex-wrap gap-x-4 gap-y-1 text-xs', className)}>
      <EarlyLink href="/legal/terms" className={link}>
        Terms
      </EarlyLink>
      <EarlyLink href="/legal/privacy" className={link}>
        Privacy
      </EarlyLink>
      <EarlyLink href="/legal/notice" className={link}>
        Legal notice
      </EarlyLink>
      <a href={`mailto:${SELLER.contactEmail}`} className={link}>
        Contact
      </a>
      {DISCORD_URL ? (
        <a href={DISCORD_URL} target="_blank" rel="noopener noreferrer" className={link}>
          Discord
        </a>
      ) : null}
    </nav>
  );
}

/**
 * Headline and supporting copy below the carousel. `invitation`: who sent the visitor here,
 * repeated from the form, which sits far below on a phone.
 */
export function LandingHero({
  callbackUrl,
  invitation = null,
}: {
  callbackUrl?: string;
  invitation?: string | null;
}) {
  return (
    <div className="max-w-2xl">
      {invitation ? (
        <p className="mb-4 inline-flex items-center gap-2 rounded-2xl bg-blue-500/10 px-3.5 py-2 text-sm font-semibold text-blue-700 ring-1 ring-inset ring-blue-500/30 dark:text-blue-300 lg:hidden">
          <UserPlus className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{invitation}</span>
        </p>
      ) : null}
      <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">
        The encyclopedia becomes your playground.
      </h1>
      <p className="mt-3 max-w-xl text-base leading-relaxed text-ink-secondary">
        Rip open a pack and pull anything from the <span className="whitespace-nowrap">T-Rex</span>{' '}
        to Michael Jackson. Complete sets, snap up bargains at auction, and beat other players with
        what you know.
      </p>
      {/* Someone on their way to a page (an invite, a shared battle) needs the
          account it asks for, not a detour through a pack. */}
      {callbackUrl ? null : (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link href={GUEST_PACK_PATH} className="btn-primary w-full sm:w-auto">
            <PackageOpen className="h-4 w-4" aria-hidden />
            Open your first pack
          </Link>
          <p className="text-sm text-ink-muted">No account needed.</p>
        </div>
      )}
      {/* Wide screens show the form beside the headline. */}
      <div className={cn('flex gap-3 lg:hidden', callbackUrl ? 'mt-5' : 'mt-4')}>
        <LandingAuthLink
          mode="register"
          callbackUrl={callbackUrl}
          className={cn(callbackUrl ? 'btn-primary' : 'btn-ghost', 'flex-1 sm:flex-none')}
        >
          Create account
        </LandingAuthLink>
        <LandingAuthLink
          mode="login"
          callbackUrl={callbackUrl}
          className="btn-ghost flex-1 sm:flex-none"
        >
          Sign in
        </LandingAuthLink>
      </div>
      {invitation ? (
        <p className="mt-3 text-sm text-ink-secondary lg:hidden">
          Just curious?{' '}
          <Link
            href={guestPackUrl(callbackUrl)}
            className="font-semibold text-ink-accent hover:underline"
          >
            Open a free pack first
          </Link>
          , no account needed.
        </p>
      ) : null}
      <p className="mt-4 text-xs text-ink-muted">
        Free. Encyclopedia content from Wikipedia, under free license (CC BY-SA).
      </p>
    </div>
  );
}

type FeatureKind =
  'packs' | 'album' | 'duel' | 'trade' | 'auction' | 'guild' | 'chat' | 'leaderboard';

interface Feature {
  kind: FeatureKind;
  icon: LucideIcon;
  title: string;
  description: string;
}

const FEATURES: readonly Feature[] = [
  {
    kind: 'packs',
    icon: PackageOpen,
    title: 'Open packs',
    description:
      'A pop star, a volcano, a forgotten king: you never know what is inside. The more an article is read, the rarer its card.',
  },
  {
    kind: 'album',
    icon: BookOpen,
    title: 'Complete your album',
    description:
      'Gather all the cards of a set to win WikiCoins and a title for your profile. That last missing card is out there somewhere.',
  },
  {
    kind: 'duel',
    icon: Swords,
    title: 'Challenge other players',
    description:
      'Your knowledge is your shield: answer questions about your opponent’s cards to block their attacks.',
  },
  {
    kind: 'trade',
    icon: ArrowLeftRight,
    title: 'Trade your duplicates',
    description:
      'Your spare card may be the one a friend has been chasing. Swap it for the one you need.',
  },
  {
    kind: 'auction',
    icon: Gavel,
    title: 'Sell at auction',
    description: 'Grab a bargain in the last seconds, or turn a lucky pull into WikiCoins.',
  },
  {
    kind: 'guild',
    icon: Users,
    title: 'Join a guild',
    description:
      'Give guildmates the cards they need, open the weekly chests together, and climb the guild board.',
  },
  {
    kind: 'chat',
    icon: MessageCircle,
    title: 'Stay in touch',
    description: 'Show friends your best pulls, talk about them, and settle it in a battle.',
  },
  {
    kind: 'leaderboard',
    icon: Trophy,
    title: 'Reach the Hall of Fame',
    description:
      'Every month the race starts again. Pull your best cards and take a place on the podium.',
  },
];

/** One scroll row per game feature, each with a small card-based visual. */
export function LandingFeatures({ cards }: { cards: readonly DisplayCard[] }) {
  return (
    <div className="divide-y divide-[var(--border)]">
      {FEATURES.map((feature) => (
        <section
          key={feature.kind}
          aria-label={feature.title}
          className="grid min-w-0 grid-cols-1 gap-6 py-10 sm:py-12 lg:grid-cols-2 lg:items-center"
        >
          <div className="max-w-md">
            <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-ink">
              <feature.icon className="h-5 w-5 text-sky-500" aria-hidden />
              {feature.title}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-secondary">{feature.description}</p>
          </div>
          <FeatureVisual kind={feature.kind} cards={cards} />
        </section>
      ))}
    </div>
  );
}

function at(cards: readonly DisplayCard[], index: number): DisplayCard | null {
  return cards[index] ?? null;
}

function MiniCard({
  card,
  className,
  size = 'default',
  small = false,
}: {
  card: DisplayCard | null;
  className?: string;
  size?: 'default' | 'large';
  /** Two side by side in half a column: smaller text, or ATK and DEF touch. */
  small?: boolean;
}) {
  if (!card) return null;
  const width = size === 'large' ? 'w-[11.7rem] sm:w-[13rem]' : 'w-36 sm:w-40';
  return (
    <div className={cn(width, size === 'large' && 'landing-large-card', 'max-w-full', className)}>
      <WikiCard card={card} interactive={false} gridDensity={small ? 'small' : 'medium'} />
    </div>
  );
}

function FeatureVisual({ kind, cards }: { kind: FeatureKind; cards: readonly DisplayCard[] }) {
  if (cards.length === 0) return <div aria-hidden className="hidden lg:block" />;

  switch (kind) {
    case 'packs':
      return (
        <div
          aria-hidden
          className="relative mx-auto h-[22rem] w-full max-w-[30rem] overflow-visible"
        >
          <MiniCard
            size="large"
            card={at(cards, 0)}
            className="absolute left-[4%] top-1/2 -translate-y-1/2 -rotate-12"
          />
          <MiniCard
            size="large"
            card={at(cards, 1)}
            className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
          />
          <MiniCard
            size="large"
            card={at(cards, 2)}
            className="absolute right-[4%] top-1/2 -translate-y-1/2 rotate-12"
          />
        </div>
      );
    case 'album':
      return (
        <div aria-hidden className="flex flex-col items-center gap-3">
          <div className="grid grid-cols-2 gap-3">
            <MiniCard card={at(cards, 3)} />
            <MiniCard card={at(cards, 4)} />
            <MiniCard card={at(cards, 5)} />
            <MiniCard card={at(cards, 6)} />
          </div>
          <div className="flex gap-2 text-[10px] font-medium">
            <span className="rounded-full bg-blue-500/15 px-2.5 py-1 text-blue-700 ring-1 ring-inset ring-blue-500/30 dark:text-blue-300">
              Science
            </span>
            <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-amber-700 ring-1 ring-inset ring-amber-500/30 dark:text-amber-300">
              History
            </span>
            <span className="rounded-full bg-pink-500/15 px-2.5 py-1 text-pink-700 ring-1 ring-inset ring-pink-500/30 dark:text-pink-300">
              For trade
            </span>
          </div>
        </div>
      );
    case 'duel':
      return (
        <div aria-hidden className="flex items-center justify-center gap-2">
          <MiniCard small card={at(cards, 7)} className="-rotate-6" />
          <span className="z-10 rounded-full bg-pink-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-card">
            VS
          </span>
          <MiniCard small card={at(cards, 8)} className="rotate-6" />
        </div>
      );
    case 'trade':
      return (
        <div aria-hidden className="flex items-center justify-center gap-2">
          <MiniCard small card={at(cards, 9)} className="-rotate-3" />
          <span className="z-10 flex h-9 w-9 items-center justify-center rounded-full bg-[var(--well)] text-ink ring-1 ring-[var(--border2)]">
            <ArrowLeftRight className="h-4 w-4" />
          </span>
          <MiniCard small card={at(cards, 10)} className="rotate-3" />
        </div>
      );
    case 'auction':
      return (
        <div aria-hidden className="flex items-start justify-center gap-3">
          <MiniCard card={at(cards, 11)} className="-rotate-2" />
          <div className="rounded-xl border border-[var(--border)] bg-[var(--well)] px-4 py-3">
            <p className="text-[10px] font-medium uppercase tracking-wider text-ink-muted">
              Live auction
            </p>
            <p className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-700 dark:text-amber-300">
              1,240
            </p>
            <p className="text-[11px] text-ink-muted">7 bids</p>
            <p className="mt-2 border-t border-[var(--border)] pt-2 font-mono text-xs tabular-nums text-ink-body">
              02:14:09
            </p>
          </div>
        </div>
      );
    case 'guild':
      return (
        <div
          aria-hidden
          className="mx-auto w-64 rounded-xl border border-[var(--border)] bg-[var(--well)] p-4"
        >
          <p className="text-sm font-semibold text-ink">The Encyclopedists</p>
          <p className="text-[11px] text-ink-muted">12 members</p>
          <ul className="mt-3 space-y-2 text-xs">
            {[
              ['E', 'Encyclo', '412', 'bg-violet-500/30 text-violet-700 dark:text-violet-200'],
              ['M', 'MarieC', '388', 'bg-pink-500/30 text-pink-700 dark:text-pink-200'],
              ['W', 'Wolfy', '301', 'bg-blue-500/30 text-blue-700 dark:text-blue-200'],
            ].map(([initial, name, score, tint]) => (
              <li key={name} className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold',
                    tint,
                  )}
                >
                  {initial}
                </span>
                <span className="flex-1 text-ink-body">{name}</span>
                <span className="font-mono tabular-nums text-ink-muted">{score}</span>
              </li>
            ))}
          </ul>
        </div>
      );
    case 'chat':
      return (
        <div aria-hidden className="mx-auto flex w-72 flex-col gap-2 text-xs">
          <p className="max-w-[85%] rounded-xl rounded-bl-sm bg-[var(--well)] px-3 py-2 text-ink-body">
            Do you have Cleopatra VII as a duplicate?
          </p>
          <p className="max-w-[85%] self-end rounded-xl rounded-br-sm bg-emerald-600/80 px-3 py-2 text-white">
            Yes! Would you trade your Marie Curie?
          </p>
          <p className="max-w-[85%] rounded-xl rounded-bl-sm bg-[var(--well)] px-3 py-2 text-ink-body">
            Deal!
          </p>
        </div>
      );
    case 'leaderboard':
      return (
        <div
          aria-hidden
          className="mx-auto w-72 overflow-hidden rounded-xl border border-[var(--border)] text-sm"
        >
          {(
            [
              ['1', 'Encyclo', '18,940', true],
              ['2', 'MarieC', '17,205', false],
              ['3', 'Wolfy', '15,880', false],
            ] as const
          ).map(([rank, name, score, first]) => (
            <p
              key={name}
              className={cn(
                'flex items-center gap-3 px-4 py-2.5',
                first === true ? 'bg-amber-400/10 font-semibold text-ink' : 'text-ink-body',
              )}
            >
              <span className="w-4 font-mono tabular-nums text-ink-muted">{rank}</span>
              <span className="flex-1">{name}</span>
              <span className="font-mono tabular-nums">{score}</span>
            </p>
          ))}
        </div>
      );
  }
}
