'use client';

/**
 * components/first-pack.tsx
 * ---------------------------------------------------------------------------
 * A visitor's first pack, before any account: open it, look at the five
 * cards, then create an account to keep them.
 *
 * The cards are stored on the server from the moment the pack opens (see
 * `lib/server/guest-packs.ts`), so leaving and coming back lands on the same
 * five, and the sign-up form has nothing to send along: the account route
 * finds them by itself.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle } from 'lucide-react';

import { ApiError, errorMessage, request } from '@/lib/api-client';
import { authLandingUrl } from '@/lib/auth-entry';
import { BOOSTER_REFILL_MS } from '@/lib/boosters';
import { cn } from '@/lib/cn';
import { GUEST_PACK_DAYS, type GuestPackState } from '@/lib/guest-pack';
import { FIRST_PACK_GUARANTEED_MINIMUM, type PackOpening } from '@/lib/packs';
import { packStill, STANDARD_PACK_ART } from '@/lib/packs/pack-art';
import { RARITY_LABELS } from '@/lib/scoring';
import { countVisit, currentSource } from '@/lib/visit-memory';

import { AuthForm, type AuthMode } from './auth-form';
import { BoosterReveal } from './booster-reveal';
import { preparePackOpening } from './pack-opener-3d';
import { PackOpeningStatus } from './pack-opening-status';
import { WikiCard } from './wiki-card';

type Stage =
  | { kind: 'sealed' }
  | { kind: 'reveal'; opening: PackOpening }
  | { kind: 'keep'; opening: PackOpening }
  | { kind: 'claimed' };

function firstStage(initial: GuestPackState): Stage {
  if (initial.kind === 'waiting') return { kind: 'keep', opening: initial.opening };
  return initial.kind === 'claimed' ? { kind: 'claimed' } : { kind: 'sealed' };
}

export function FirstPack({ initial }: { initial: GuestPackState }) {
  const [stage, setStage] = useState<Stage>(() => firstStage(initial));

  // Each step replaces the whole page, so it starts from the top.
  const shown = useRef(stage.kind);
  useEffect(() => {
    if (shown.current === stage.kind) return;
    shown.current = stage.kind;
    window.scrollTo(0, 0);
  }, [stage.kind]);

  switch (stage.kind) {
    case 'sealed':
      return (
        <SealedPack
          onOpened={(opening) => setStage({ kind: 'reveal', opening })}
          onClaimed={() => setStage({ kind: 'claimed' })}
        />
      );
    case 'reveal':
      return (
        <div className="mx-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-[var(--border)] [background:var(--stage-bg)] [box-shadow:var(--shadow-raised-lg)] sm:rounded-3xl">
          <h1 className="sr-only">Your first pack</h1>
          <BoosterReveal
            opening={stage.opening}
            doneLabel="Keep my cards"
            onDone={() => setStage({ kind: 'keep', opening: stage.opening })}
          />
        </div>
      );
    case 'keep':
      return <KeepCards opening={stage.opening} />;
    case 'claimed':
      return <AlreadyOpened />;
  }
}

function SealedPack({
  onOpened,
  onClaimed,
}: {
  onOpened: (opening: PackOpening) => void;
  onClaimed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // An invite opened before the pack: the account leads on to it.
  const callbackUrl = useSearchParams()?.get('callbackUrl') ?? undefined;

  // The 3D pack is a large download: it starts while the visitor reads.
  useEffect(() => {
    void preparePackOpening(STANDARD_PACK_ART.front, 5).catch(() => undefined);
  }, []);

  async function open() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { opening } = await request<{ opening: PackOpening }>('/api/packs/guest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: currentSource() }),
      });
      countVisit('first_pack');
      onOpened(opening);
    } catch (caught) {
      const code = caught instanceof ApiError ? caught.body?.code : undefined;
      if (code === 'SIGNED_IN') {
        window.location.assign('/pack');
        return;
      }
      if (code === 'CLAIMED') {
        onClaimed();
        return;
      }
      setError(errorMessage(caught, 'Your pack did not open. Please try again.'));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center text-center">
      <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">
        Open your first pack
      </h1>
      <p className="mt-2 max-w-md text-base leading-relaxed text-ink-secondary">
        Five cards made from real Wikipedia articles, at least one{' '}
        {RARITY_LABELS[FIRST_PACK_GUARANTEED_MINIMUM]} or better. No account needed, and players get
        a new free pack every {BOOSTER_REFILL_MS / 60_000} minutes.
      </p>
      {/* The button below says the same thing: this one is for a tap on the pack itself. */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        disabled={busy}
        onClick={() => void open()}
        className={cn(
          'mt-6 aspect-[600/1026] h-[min(24rem,45dvh)] min-h-48 cursor-pointer transition-transform duration-300 hover:-rotate-2 hover:scale-[1.03]',
          busy && 'motion-safe:animate-pulse',
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          {...packStill(STANDARD_PACK_ART.front)}
          sizes="225px"
          alt=""
          width={600}
          height={1026}
          fetchPriority="high"
          draggable={false}
          className="h-full w-full object-contain drop-shadow-xl"
        />
      </button>
      <div className="mt-6 flex min-h-[2.75rem] w-full items-center justify-center">
        {busy ? (
          <PackOpeningStatus busy />
        ) : (
          <button type="button" onClick={() => void open()} className="btn-primary w-full max-w-xs">
            Open my pack
          </button>
        )}
      </div>
      {error ? (
        <p
          role="alert"
          className="mt-4 flex max-w-md items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-left text-sm text-red-700 dark:text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {error}{' '}
            <Link
              href={authLandingUrl('register', callbackUrl)}
              className="font-semibold underline"
            >
              Create account
            </Link>
          </span>
        </p>
      ) : null}
      <p className="mt-4 text-sm text-ink-muted">
        Already have an account?{' '}
        <Link
          href={authLandingUrl('login', callbackUrl)}
          className="text-ink-accent hover:underline"
        >
          Sign in
        </Link>
      </p>
    </div>
  );
}

/** Tilt of each card in the hand of five. */
const FAN = ['-rotate-6', '-rotate-3', '', 'rotate-3', 'rotate-6'];

function KeepCards({ opening }: { opening: PackOpening }) {
  const [mode, setMode] = useState<AuthMode>('register');
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that led here is gone: keyboards and screen readers go on from the title.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const count = opening.cards.length;

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-8 lg:grid-cols-2 lg:items-center lg:gap-12">
      <div className="min-w-0 text-center">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-3xl font-bold tracking-tight text-ink outline-none sm:text-4xl"
        >
          Keep your {count} cards
        </h1>
        <p className="mx-auto mt-2 max-w-md text-base leading-relaxed text-ink-secondary">
          Create an account and they are yours. This browser holds them for {GUEST_PACK_DAYS} days.
        </p>
        {/* The card face is designed at 13rem wide: the whole hand is scaled down instead. */}
        <ul
          aria-label="Your cards"
          className="mt-6 flex justify-center py-6 [zoom:0.48] sm:py-8 sm:[zoom:0.62] lg:[zoom:0.72]"
        >
          {opening.cards.map((card, index) => (
            <li
              key={`${card.id}-${index}`}
              className={cn(
                'isolate w-52 shrink-0',
                index > 0 && '-ml-24',
                FAN[index % FAN.length],
              )}
            >
              <WikiCard
                card={card}
                size="lg"
                interactive={false}
                action={null}
                skipArticleFetch
                variant={opening.variants[index]}
              />
            </li>
          ))}
        </ul>
      </div>
      <AuthForm mode={mode} onModeChange={setMode} guestCards={count} />
    </div>
  );
}

function AlreadyOpened() {
  const [mode, setMode] = useState<AuthMode>('login');
  return (
    <div className="mx-auto w-full max-w-md">
      <h1 className="text-center text-3xl font-bold tracking-tight text-ink">
        You already opened your first pack
      </h1>
      <p className="mb-6 mt-2 text-center text-base leading-relaxed text-ink-secondary">
        Its cards are in the account created on this browser. Sign in to open more.
      </p>
      <AuthForm mode={mode} onModeChange={setMode} />
    </div>
  );
}
