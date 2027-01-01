'use client';

/**
 * components/season-recap-story.tsx
 * ---------------------------------------------------------------------------
 * "Your first season": story slides about the player's year, tapped or
 * swiped through, ending on a summary card whose Share button sends a link
 * to the player's public recap page (`/recap/<code>`). Reads the recap from
 * `GET /api/recap`; renders nothing but the slides, so it also works as a
 * full-page experience on phones.
 */

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useSession } from 'next-auth/react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Crown,
  Globe,
  Handshake,
  Layers,
  Loader2,
  RotateCcw,
  Share2,
  Sparkles,
  Swords,
  type LucideIcon,
} from 'lucide-react';

import { ApiError, getSeasonRecap, hasSeasonRecap } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import type { DisplayCard } from '@/lib/card-types';
import type { RarityTier } from '@/lib/scoring';
import {
  isRecapSeason,
  recapShareText,
  recapStats,
  sharedRecapHeading,
  type RecapSlide,
  type RecapStatIcon,
  type SeasonRecap,
} from '@/lib/season-recap';
import {
  buildProfileShareUrl,
  buildRecapShareUrl,
  copyTextToClipboard,
  shareLink,
} from '@/lib/share';

import { CardDetailsModal } from './cards/card-details-modal';
import { EarlyLink } from './early-link';
import { LoadError } from './load-error';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';

/**
 * One scene per slide position, so the story keeps moving: a base gradient
 * and two soft colour orbs that drift behind it.
 */
const SCENES = [
  {
    base: 'from-indigo-600 via-violet-600 to-fuchsia-500',
    orbA: 'bg-fuchsia-400',
    orbB: 'bg-sky-400',
  },
  { base: 'from-sky-600 via-indigo-600 to-violet-600', orbA: 'bg-cyan-300', orbB: 'bg-violet-400' },
  { base: 'from-emerald-600 via-teal-600 to-sky-600', orbA: 'bg-lime-300', orbB: 'bg-sky-300' },
  {
    base: 'from-rose-500 via-fuchsia-600 to-indigo-600',
    orbA: 'bg-amber-300',
    orbB: 'bg-indigo-400',
  },
  { base: 'from-amber-500 via-orange-500 to-rose-500', orbA: 'bg-yellow-200', orbB: 'bg-rose-400' },
  { base: 'from-violet-700 via-indigo-700 to-sky-600', orbA: 'bg-pink-400', orbB: 'bg-cyan-300' },
] as const;

const STAT_ICONS: Record<RecapStatIcon, LucideIcon> = {
  cards: Layers,
  firsts: Globe,
  battles: Swords,
  deals: Handshake,
};

/** The colour of the halo behind a card, by rarity. */
const HALO: Partial<Record<RarityTier, string>> = {
  LEGENDARY: '#fcd34d',
  ULTRA_RARE: '#f0abfc',
  SUPER_RARE: '#7dd3fc',
  RARE: '#86efac',
};

/** Props that make an element rise into place `step` beats after the slide opens. */
function rise(step: number) {
  return {
    className: 'motion-safe:animate-rise-in',
    style: { animationDelay: `${120 + step * 110}ms` },
  };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

/** Counts from 0 up to `target` with an ease-out, or shows it at once for reduced motion. */
function useCountUp(target: number, durationMs = 1400): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (target <= 0 || prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      setValue(target);
      return;
    }
    let frame = 0;
    const startedAt = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / durationMs);
      setValue(Math.round(target * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs]);
  return value;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'ready'; recap: SeasonRecap; shareCode: string | null }
  | { kind: 'closed'; message: string }
  | { kind: 'error'; message: string };

export function SeasonRecapStory() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    getSeasonRecap()
      .then(({ recap, shareCode }) => alive && setState({ kind: 'ready', recap, shareCode }))
      .catch((error: unknown) => {
        if (!alive) return;
        if (error instanceof ApiError && error.status === 404) {
          setState({ kind: 'closed', message: error.message });
        } else {
          setState({
            kind: 'error',
            message: error instanceof Error ? error.message : 'Could not load your recap.',
          });
        }
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  if (state.kind === 'loading') {
    return (
      <div className="flex min-h-[60dvh] items-center justify-center" aria-live="polite">
        <Loader2 className="h-6 w-6 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Gathering your season…</span>
      </div>
    );
  }
  if (state.kind === 'error') {
    return <LoadError message={state.message} onRetry={() => setAttempt((count) => count + 1)} />;
  }
  if (state.kind !== 'ready') {
    return (
      <div className="panel mx-auto max-w-md space-y-4 p-8 text-center">
        <p className="text-sm text-ink-muted">{state.message}</p>
        <Link href="/pack" className="btn-primary inline-flex">
          Back to packs
        </Link>
      </div>
    );
  }
  return <RecapSlides recap={state.recap} shareCode={state.shareCode} />;
}

export function RecapSlides({
  recap,
  shareCode = null,
}: {
  recap: SeasonRecap;
  shareCode?: string | null;
}) {
  const [index, setIndex] = useState(0);
  const total = recap.slides.length;
  const slide = recap.slides[index]!;
  const scene = SCENES[index % SCENES.length]!;

  const go = useCallback(
    (delta: number) => setIndex((current) => Math.min(Math.max(current + delta, 0), total - 1)),
    [total],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The card details window has its own keys; leave the story where it is.
      if (document.querySelector('[role="dialog"]')) return;
      if (event.key === 'ArrowRight') go(1);
      if (event.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  return (
    <section
      aria-roledescription="story"
      aria-label={recap.heading}
      className={cn(
        'relative isolate mx-auto flex min-h-[min(78dvh,44rem,calc(100dvh-10rem))] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-gradient-to-br text-white shadow-[0_30px_80px_-30px_rgba(76,29,149,0.6)] transition-colors duration-700',
        scene.base,
      )}
    >
      <SceneBackdrop orbA={scene.orbA} orbB={scene.orbB} />
      <Snowfall />
      {/* Story progress: one bar per slide. */}
      <div className="pointer-events-none relative z-10 flex gap-1 px-4 pt-4" aria-hidden>
        {recap.slides.map((_, position) => (
          <span key={position} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
            <span
              className={cn(
                'block h-full rounded-full bg-white transition-all duration-500',
                position === index && 'shadow-[0_0_8px_rgba(255,255,255,0.9)]',
                position <= index ? 'w-full' : 'w-0',
              )}
            />
          </span>
        ))}
      </div>
      <p className="pointer-events-none relative z-10 px-5 pt-3 text-[11px] font-bold uppercase tracking-[0.2em] text-white/75">
        WikiDecks · {recap.year}
      </p>

      <div
        key={index}
        className={cn(
          'relative z-10 flex flex-1 flex-col items-center justify-center px-6 py-6 text-center motion-safe:animate-reveal-card max-sm:py-3',
          // The slide sits above the tap zones: let taps through, except on the
          // last slide, which has its own buttons and no zones.
          slide.kind !== 'summary' && 'pointer-events-none',
        )}
        aria-live="polite"
      >
        <SlideBody slide={slide} recap={recap} shareCode={shareCode} onReplay={() => setIndex(0)} />
      </div>

      {/* Tap zones: left third back, the rest forward (story convention). The
          arrows below do the same for keyboards and screen readers. They keep
          the normal cursor: a resize arrow read as "drag to resize". */}
      {slide.kind !== 'summary' ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            data-tap-zone="back"
            onClick={() => go(-1)}
            disabled={index === 0}
            className="absolute inset-y-0 left-0 z-0 w-1/3 cursor-default"
          />
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            data-tap-zone="forward"
            onClick={() => go(1)}
            className="absolute inset-y-0 right-0 z-0 w-2/3 cursor-default"
          />
        </>
      ) : null}

      <nav className="relative z-10 flex items-center justify-between px-4 pb-4" aria-label="Recap">
        <button
          type="button"
          onClick={() => go(-1)}
          disabled={index === 0}
          aria-label="Previous slide"
          className="rounded-full bg-white/15 p-2.5 backdrop-blur transition hover:bg-white/25 disabled:opacity-30"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
        <span className="text-xs font-semibold text-white/80">
          {index + 1} / {total}
        </span>
        <button
          type="button"
          onClick={() => go(1)}
          disabled={index === total - 1}
          aria-label="Next slide"
          className="rounded-full bg-white/15 p-2.5 backdrop-blur transition hover:bg-white/25 disabled:opacity-30"
        >
          <ChevronRight className="h-5 w-5" aria-hidden />
        </button>
      </nav>
    </section>
  );
}

function SlideBody({
  slide,
  recap,
  shareCode,
  onReplay,
}: {
  slide: RecapSlide;
  recap: SeasonRecap;
  shareCode: string | null;
  onReplay: () => void;
}) {
  switch (slide.kind) {
    case 'intro':
      return <IntroSlide slide={slide} year={recap.year} />;
    case 'stat':
      return <StatSlide slide={slide} />;
    case 'title':
      // By name, not by "The …": a favorite corner can be "The Beatles songs".
      return <TitleSlide slide={slide} persona={slide.value === recap.persona.title} />;
    case 'card':
      return <CardSlide slide={slide} />;
    case 'summary':
      return (
        <>
          <Confetti />
          <RecapSummary recap={recap} shareCode={shareCode} onReplay={onReplay} />
        </>
      );
  }
}

/** A glowing rounded badge for a slide's picture. */
/*
 * Emblem takes its icon as children, not as a component prop: the shared recap
 * page is a Server Component, and a component (a function) can't cross into a
 * Client Component as a prop.
 */
export function Emblem({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'relative mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-white/15 shadow-[0_0_44px_-6px_rgba(255,255,255,0.7)] ring-1 ring-inset ring-white/35 backdrop-blur-md [&>svg]:h-8 [&>svg]:w-8',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A huge, faint word behind the slide, like a print on the paper. */
function Watermark({ children }: { children: string }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute left-1/2 top-1/2 -z-10 -translate-x-1/2 -translate-y-1/2 select-none whitespace-nowrap text-center text-[7.5rem] font-black leading-none tracking-tighter text-white/[0.09] sm:text-[9rem]"
    >
      {children}
    </span>
  );
}

function IntroSlide({
  slide,
  year,
}: {
  slide: Extract<RecapSlide, { kind: 'intro' }>;
  year: number;
}) {
  return (
    <div className="relative w-full space-y-5">
      <Watermark>{String(year)}</Watermark>
      <div {...rise(0)}>
        <Emblem className="text-amber-200">
          <Sparkles aria-hidden />
        </Emblem>
      </div>
      <h2
        {...rise(1)}
        className="text-[2.75rem] font-black leading-[1.05] tracking-tight drop-shadow-sm motion-safe:animate-rise-in"
      >
        {slide.title}
      </h2>
      <p
        {...rise(2)}
        className="text-base text-white/85 [overflow-wrap:anywhere] motion-safe:animate-rise-in"
      >
        {slide.line}
      </p>
      <p
        {...rise(4)}
        className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white/80 motion-safe:animate-rise-in"
      >
        Tap to continue
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
      </p>
    </div>
  );
}

function StatSlide({ slide }: { slide: Extract<RecapSlide, { kind: 'stat' }> }) {
  const shown = useCountUp(slide.value);
  const formatted = slide.value.toLocaleString('en-US');
  const StatIcon = slide.icon ? STAT_ICONS[slide.icon] : null;
  return (
    <div className="relative w-full space-y-4">
      <Watermark>{formatted}</Watermark>
      {StatIcon ? (
        <div {...rise(0)}>
          <Emblem>
            <StatIcon aria-hidden />
          </Emblem>
        </div>
      ) : null}
      <p
        {...rise(1)}
        aria-label={formatted}
        className="bg-gradient-to-b from-white to-white/70 bg-clip-text text-8xl font-black tabular-nums tracking-tight text-transparent drop-shadow-[0_4px_24px_rgba(0,0,0,0.18)] motion-safe:animate-rise-in max-sm:text-7xl"
      >
        {shown.toLocaleString('en-US')}
      </p>
      <p {...rise(2)} className="text-2xl font-bold motion-safe:animate-rise-in">
        {slide.label}
      </p>
      <p
        {...rise(3)}
        className="mx-auto max-w-xs text-sm text-white/80 motion-safe:animate-rise-in"
      >
        {slide.line}
      </p>
    </div>
  );
}

function TitleSlide({
  slide,
  persona,
}: {
  slide: Extract<RecapSlide, { kind: 'title' }>;
  persona: boolean;
}) {
  return (
    <div className="relative w-full space-y-4">
      <div {...rise(0)}>
        <Emblem className={persona ? 'text-amber-200' : undefined}>
          {persona ? <Crown aria-hidden /> : <BookOpen aria-hidden />}
        </Emblem>
      </div>
      <p
        {...rise(1)}
        className="text-xs font-bold uppercase tracking-[0.2em] text-white/70 motion-safe:animate-rise-in"
      >
        {persona ? 'This season you were' : 'Favorite corner'}
      </p>
      <p
        {...rise(2)}
        className={cn(
          'text-[2.75rem] font-black leading-[1.05] tracking-tight [overflow-wrap:anywhere] motion-safe:animate-rise-in',
          persona && 'bg-gradient-to-b from-amber-100 to-amber-300 bg-clip-text text-transparent',
        )}
      >
        {slide.value}
      </p>
      <p
        {...rise(3)}
        className="mx-auto max-w-xs text-sm text-white/80 motion-safe:animate-rise-in"
      >
        {slide.line}
      </p>
    </div>
  );
}

function CardSlide({ slide }: { slide: Extract<RecapSlide, { kind: 'card' }> }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <div className="flex w-full flex-col items-center gap-5">
      <p
        {...rise(0)}
        className="text-xs font-bold uppercase tracking-[0.2em] text-white/75 motion-safe:animate-rise-in"
      >
        {slide.label}
      </p>
      <div {...rise(1)} className="relative isolate motion-safe:animate-rise-in">
        <CardHalo rarity={slide.card.rarity} />
        <div className="motion-safe:animate-float-slow">
          {/* The slide lets taps through to the story; the card takes its own. */}
          <button
            type="button"
            onClick={() => setDetailsOpen(true)}
            aria-label={`See ${slide.card.displayTitle} up close`}
            className="pointer-events-auto block w-44 cursor-pointer rounded-2xl drop-shadow-2xl transition-transform duration-300 hover:-translate-y-1 hover:scale-[1.03] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white sm:w-48"
          >
            <WikiCard card={slide.card} interactive={false} />
          </button>
        </div>
      </div>
      <p {...rise(2)} className="max-w-xs text-sm text-white/85 motion-safe:animate-rise-in">
        {slide.line}
      </p>
      <p {...rise(3)} className="text-[11px] font-medium text-white/60 motion-safe:animate-rise-in">
        Tap the card to see it up close
      </p>
      {detailsOpen ? (
        <RecapCardDetails card={slide.card} onClose={() => setDetailsOpen(false)} />
      ) : null}
    </div>
  );
}

/** A slow turning halo in a card's rarity colour; place it inside a `relative` box. */
export function CardHalo({ rarity, className }: { rarity: RarityTier; className?: string }) {
  const halo = HALO[rarity] ?? 'rgba(255,255,255,0.85)';
  return (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute left-1/2 top-1/2 -z-10 h-80 w-80 -translate-x-1/2 -translate-y-1/2',
        className,
      )}
    >
      {/* A white bloom right behind the card, so the halo reads on any backdrop. */}
      <span className="absolute inset-[22%] rounded-full bg-white/55 blur-2xl" />
      <span
        className="absolute inset-0 rounded-full opacity-90 mix-blend-screen blur-xl motion-safe:animate-halo-spin"
        style={{
          background: `conic-gradient(from 0deg, ${halo}, transparent 18%, ${halo} 33%, transparent 51%, ${halo} 66%, transparent 84%, ${halo})`,
        }}
      />
    </span>
  );
}

/** The usual card details window, for a card the player owns or once owned. */
function RecapCardDetails({ card, onClose }: { card: DisplayCard; onClose: () => void }) {
  const { isPro } = usePlayer();
  return (
    <CardDetailsModal
      card={card}
      portal
      owner={null}
      isPro={isPro}
      onClose={onClose}
      onChanged={() => undefined}
    />
  );
}

/** A number that counts up once, read out at its final value. */
function CountUp({ value }: { value: number }) {
  const shown = useCountUp(value, 1100);
  return <span aria-label={value.toLocaleString('en-US')}>{shown.toLocaleString('en-US')}</span>;
}

/** Two soft colour orbs drifting behind the slide, and a light from above. */
export function SceneBackdrop({ orbA, orbB }: { orbA: string; orbB: string }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <span
        className={cn(
          'absolute -left-1/4 -top-1/4 h-[65%] w-[90%] rounded-full opacity-60 blur-3xl transition-colors duration-700 motion-safe:animate-orb-drift',
          orbA,
        )}
      />
      <span
        className={cn(
          'absolute -bottom-1/4 -right-1/4 h-[65%] w-[90%] rounded-full opacity-50 blur-3xl transition-colors duration-700 [animation-delay:-7s] motion-safe:animate-orb-drift',
          orbB,
        )}
      />
      <span className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.22),transparent_60%)]" />
    </div>
  );
}

/** A one-time burst of confetti over the summary; nothing for reduced motion. */
function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        left: (i * 29) % 100,
        drift: ((i * 47) % 120) - 60,
        delay: (i % 9) * 0.07,
        width: 6 + (i % 3) * 2,
        colour: ['#fde68a', '#f9a8d4', '#a5f3fc', '#ffffff', '#c4b5fd', '#86efac'][i % 6],
        round: i % 4 === 0,
      })),
    [],
  );
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden motion-reduce:hidden"
    >
      {pieces.map((piece, i) => (
        <span
          key={i}
          className={cn(
            'absolute -top-4 block opacity-0 motion-safe:animate-confetti-fall',
            piece.round ? 'rounded-full' : 'rounded-[2px]',
          )}
          style={
            {
              left: `${piece.left}%`,
              width: piece.width,
              height: piece.round ? piece.width : piece.width * 1.6,
              background: piece.colour,
              animationDelay: `${piece.delay}s`,
              '--drift': `${piece.drift}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

export function RecapSummary({
  recap,
  shareCode = null,
  onReplay,
}: {
  recap: SeasonRecap;
  shareCode?: string | null;
  onReplay: () => void;
}) {
  const { data: session } = useSession();
  const { notify } = useToast();
  const stats = useMemo(() => recapStats(recap).slice(0, 4), [recap]);

  async function share() {
    const text = recapShareText(recap);
    const origin = window.location.origin;
    if (shareCode) {
      // The link opens this player's recap page; on phones the share sheet
      // also carries the line, on desktop only the link is copied.
      const url = buildRecapShareUrl(origin, shareCode);
      const outcome = await shareLink({ title: sharedRecapHeading(recap), text, url });
      if (outcome === 'copied') notify('Link copied.', 'success');
      if (outcome === 'failed') notify('Could not copy the link.', 'error');
      return;
    }
    // Without a signed link (server not configured) keep the old text share.
    const url = (session?.user?.id && buildProfileShareUrl(origin, session.user.id)) || origin;
    const outcome = await shareLink({ title: recap.heading, text, url }, undefined, (link) =>
      copyTextToClipboard(`${text} ${link}`),
    );
    if (outcome === 'copied') notify('Recap copied.', 'success');
    if (outcome === 'failed') notify('Could not copy your recap.', 'error');
  }

  return (
    <div className="w-full space-y-5 max-sm:space-y-3">
      <div className="rounded-2xl bg-white/10 p-5 text-left ring-1 ring-inset ring-white/25 backdrop-blur-md max-sm:p-4">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">
          {recap.heading}
        </p>
        <p translate="no" className="mt-1 text-2xl font-black">
          {recap.username}
        </p>
        <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-300/20 px-2.5 py-0.5 text-sm font-semibold text-amber-100 ring-1 ring-inset ring-amber-200/40">
          <Crown className="h-3.5 w-3.5" aria-hidden />
          {recap.persona.title}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 max-sm:mt-3 max-sm:gap-2">
          {stats.map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl bg-white/10 px-3 py-2 max-sm:py-1.5 [&:last-child:nth-child(odd)]:col-span-2"
            >
              <dt className="text-[11px] font-medium uppercase tracking-wide text-white/65">
                {label}
              </dt>
              <dd className="text-xl font-black tabular-nums">
                <CountUp value={value} />
              </dd>
            </div>
          ))}
        </dl>
        {recap.favouriteCategory ? (
          <p className="mt-3 text-xs text-white/75">
            Favorite corner:{' '}
            <span className="font-semibold text-white">{recap.favouriteCategory}</span>
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => void share()}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-5 py-3 text-sm font-bold text-indigo-700 shadow-lg transition hover:bg-indigo-50"
        >
          <Share2 className="h-4 w-4" aria-hidden />
          Share my season
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onReplay}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-white/15 px-4 py-2.5 text-sm font-semibold transition hover:bg-white/25"
          >
            <RotateCcw className="h-4 w-4" aria-hidden />
            Replay
          </button>
          <Link
            href="/pack"
            className="inline-flex flex-1 items-center justify-center rounded-full bg-white/15 px-4 py-2.5 text-sm font-semibold transition hover:bg-white/25"
          >
            Open a pack
          </Link>
        </div>
      </div>
    </div>
  );
}

/** Quiet, deterministic snow dots; static for reduced motion. */
export function Snowfall() {
  const flakes = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => ({
        left: (i * 37) % 100,
        top: (i * 53) % 100,
        size: 2 + (i % 3),
        delay: (i % 7) * 0.4,
      })),
    [],
  );
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {flakes.map((flake, i) => (
        <span
          key={i}
          className="absolute rounded-full bg-white/50 motion-safe:animate-sparkle-twinkle"
          style={{
            left: `${flake.left}%`,
            top: `${flake.top}%`,
            width: flake.size,
            height: flake.size,
            animationDelay: `${flake.delay}s`,
          }}
        />
      ))}
    </div>
  );
}

/** Small pill linking to the recap while it is in season. */
export function RecapChip() {
  const { status } = useSession();
  const [inSeason, setInSeason] = useState(false);
  useEffect(() => {
    // Decided on the client so a cached page never shows it out of season. Asked once the
    // player is known, with the page's other small reads.
    if (status !== 'authenticated' || !isRecapSeason(new Date())) return;
    hasSeasonRecap().then(
      ({ available }) => setInSeason(available),
      () => undefined,
    );
  }, [status]);
  if (!inSeason) return null;
  return (
    <EarlyLink
      href="/recap"
      className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-3 py-1 text-xs font-bold text-white shadow-sm transition hover:brightness-110"
    >
      <Sparkles className="h-3.5 w-3.5" aria-hidden />
      Your season recap
    </EarlyLink>
  );
}
