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
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { ChevronLeft, ChevronRight, Loader2, RotateCcw, Share2, Sparkles } from 'lucide-react';

import { ApiError, getSeasonRecap, hasSeasonRecap } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import {
  isRecapSeason,
  recapShareText,
  recapYear,
  sharedRecapHeading,
  type RecapSlide,
  type SeasonRecap,
} from '@/lib/season-recap';
import {
  buildProfileShareUrl,
  buildRecapShareUrl,
  copyTextToClipboard,
  shareLink,
} from '@/lib/share';

import { LoadError } from './load-error';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';

/** One soft gradient per slide position, so the story keeps moving. */
const BACKDROPS = [
  'from-indigo-600 via-violet-600 to-fuchsia-500',
  'from-sky-600 via-indigo-600 to-violet-600',
  'from-emerald-600 via-teal-600 to-sky-600',
  'from-rose-500 via-fuchsia-600 to-indigo-600',
  'from-amber-500 via-orange-500 to-rose-500',
  'from-violet-700 via-indigo-700 to-sky-600',
];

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

  const go = useCallback(
    (delta: number) => setIndex((current) => Math.min(Math.max(current + delta, 0), total - 1)),
    [total],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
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
        'relative mx-auto flex min-h-[min(78dvh,44rem)] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-gradient-to-br text-white shadow-[0_30px_80px_-30px_rgba(76,29,149,0.6)] transition-colors duration-700',
        BACKDROPS[index % BACKDROPS.length],
      )}
    >
      <Snowfall />
      {/* Story progress: one bar per slide. */}
      <div className="pointer-events-none relative z-10 flex gap-1 px-4 pt-4" aria-hidden>
        {recap.slides.map((_, position) => (
          <span key={position} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
            <span
              className={cn(
                'block h-full rounded-full bg-white transition-all duration-500',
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
          'relative z-10 flex flex-1 flex-col items-center justify-center px-6 py-6 text-center motion-safe:animate-reveal-card',
          // The slide sits above the tap zones: let taps through, except on the
          // last slide, which has its own buttons and no zones.
          slide.kind !== 'summary' && 'pointer-events-none',
        )}
        aria-live="polite"
      >
        <SlideBody slide={slide} recap={recap} shareCode={shareCode} onReplay={() => setIndex(0)} />
      </div>

      {/* Tap zones: left third back, the rest forward (story convention). The
          arrows below do the same for keyboards and screen readers. */}
      {slide.kind !== 'summary' ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            data-tap-zone="back"
            onClick={() => go(-1)}
            disabled={index === 0}
            className="absolute inset-y-0 left-0 z-0 w-1/3 cursor-w-resize disabled:cursor-default"
          />
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            data-tap-zone="forward"
            onClick={() => go(1)}
            className="absolute inset-y-0 right-0 z-0 w-2/3 cursor-e-resize"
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
      return (
        <div className="space-y-4">
          <Sparkles className="mx-auto h-10 w-10 text-amber-200" aria-hidden />
          <h2 className="text-4xl font-black leading-tight tracking-tight">{slide.title}</h2>
          <p className="text-base text-white/85 [overflow-wrap:anywhere]">{slide.line}</p>
          <p className="text-xs text-white/60">Tap to continue</p>
        </div>
      );
    case 'stat':
      return (
        <div className="space-y-3">
          <p className="text-7xl font-black tabular-nums tracking-tight drop-shadow-sm">
            {slide.value.toLocaleString('en-US')}
          </p>
          <p className="text-xl font-bold">{slide.label}</p>
          <p className="mx-auto max-w-xs text-sm text-white/80">{slide.line}</p>
        </div>
      );
    case 'title':
      return (
        <div className="space-y-3">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/70">
            {slide.value.startsWith('The ') ? 'This season you were' : 'Favorite corner'}
          </p>
          <p className="text-4xl font-black leading-tight tracking-tight">{slide.value}</p>
          <p className="mx-auto max-w-xs text-sm text-white/80">{slide.line}</p>
        </div>
      );
    case 'card':
      return (
        <div className="flex w-full flex-col items-center gap-4">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-white/75">
            {slide.label}
          </p>
          <div className="pointer-events-none w-44 rotate-[-3deg] drop-shadow-2xl sm:w-48">
            <WikiCard card={slide.card} interactive={false} />
          </div>
          <p className="max-w-xs text-sm text-white/85">{slide.line}</p>
        </div>
      );
    case 'summary':
      return <RecapSummary recap={recap} shareCode={shareCode} onReplay={onReplay} />;
  }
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
  const stats = useMemo(
    () =>
      [
        ['Cards', recap.totals.cardsCollected],
        ['Articles', recap.totals.uniqueOwned],
        ['Battles won', recap.totals.battlesWon],
        ['World firsts', recap.totals.worldFirsts],
      ] as const,
    [recap],
  );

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
    <div className="w-full space-y-5">
      <div className="rounded-2xl bg-white/10 p-5 text-left ring-1 ring-inset ring-white/25 backdrop-blur-md">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/70">
          {recap.heading}
        </p>
        <p className="mt-1 text-2xl font-black">{recap.username}</p>
        <p className="text-sm font-semibold text-amber-200">{recap.persona.title}</p>
        <dl className="mt-4 grid grid-cols-2 gap-3">
          {stats.map(([label, value]) => (
            <div key={label} className="rounded-xl bg-white/10 px-3 py-2">
              <dt className="text-[11px] font-medium uppercase tracking-wide text-white/65">
                {label}
              </dt>
              <dd className="text-xl font-black tabular-nums">{value.toLocaleString('en-US')}</dd>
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
  const [inSeason, setInSeason] = useState(false);
  useEffect(() => {
    // Decided on the client so a cached page never shows it out of season.
    const now = new Date();
    if (!isRecapSeason(now)) return;
    // Until January 15th it looks back on last year, which a new player did not play.
    if (recapYear(now) === now.getUTCFullYear()) setInSeason(true);
    else
      hasSeasonRecap().then(
        ({ available }) => setInSeason(available),
        () => undefined,
      );
  }, []);
  if (!inSeason) return null;
  return (
    <Link
      href="/recap"
      className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-3 py-1 text-xs font-bold text-white shadow-sm transition hover:brightness-110"
    >
      <Sparkles className="h-3.5 w-3.5" aria-hidden />
      Your season recap
    </Link>
  );
}
