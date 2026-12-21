'use client';

/**
 * components/contest-prize-pack.tsx
 * ---------------------------------------------------------------------------
 * The weekly contest winner's free PRO pack, on the Packs page. A slim strip
 * above the packs says the pack is waiting and opens it in place; it only
 * shows while a prize pack is still sealed, so the page stays as sober as
 * usual the rest of the time. The contest notification links here
 * (`/pack#contest-prize`).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Trophy } from 'lucide-react';

import {
  type ContestPrizePack,
  errorMessage,
  getContestPrizePacks,
  openContestPrizePack,
  withTurnstileStepUp,
} from '@/lib/api-client';
import { CONTEST_PRIZE_ANCHOR } from '@/lib/contests';
import type { PackOpening } from '@/lib/packs';
import { useDelayedFlag } from '@/lib/use-delayed-flag';

import { useTurnstileChallenge } from './turnstile-widget';

/** The sealed prize packs of a signed-in player, refetched when `version` moves. */
export function useContestPrizePacks(userId: string | undefined, version = 0) {
  const [packs, setPacks] = useState<ContestPrizePack[]>([]);
  useEffect(() => {
    if (!userId) {
      setPacks([]);
      return;
    }
    let current = true;
    getContestPrizePacks()
      .then((result) => {
        if (current) setPacks(result.packs);
      })
      .catch(() => {
        // A bonus, never a gate: stay hidden if it can't load.
      });
    return () => {
      current = false;
    };
  }, [userId, version]);
  return packs;
}

export function ContestPrizePackStrip({
  pack,
  onOpened,
}: {
  pack: ContestPrizePack;
  onOpened: (opening: PackOpening) => void;
}) {
  const { requestTurnstileToken } = useTurnstileChallenge();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const discovering = useDelayedFlag(pending, 1800);

  const open = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await withTurnstileStepUp(
        (token) => openContestPrizePack(pack.resultId, token),
        requestTurnstileToken,
      );
      onOpened(result.opening);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not open your prize pack.'));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, [pack.resultId, requestTurnstileToken, onOpened]);

  return (
    <section
      id={CONTEST_PRIZE_ANCHOR}
      aria-label="Contest prize"
      className="relative mx-auto flex w-full max-w-xl scroll-mt-24 flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-amber-400/50 bg-gradient-to-r from-amber-400/15 via-[var(--surface)] to-violet-500/15 px-3 py-2 shadow-sm"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-400/25 text-amber-700 dark:text-amber-300">
        <Trophy className="h-5 w-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-ink">Your contest prize: a free PRO pack</p>
        <p className="text-xs text-ink-secondary">
          You won {pack.themeName}. 15 cards with PRO odds, ready to open.
        </p>
      </div>
      <button
        type="button"
        onClick={() => void open()}
        disabled={pending}
        className="btn-primary shrink-0 px-4 py-1.5 text-sm"
      >
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
        {pending ? (discovering ? 'Discovering cards…' : 'Opening…') : 'Open it'}
      </button>
      {error ? (
        <p role="alert" className="w-full text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
    </section>
  );
}
