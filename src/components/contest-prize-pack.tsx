'use client';

/**
 * components/contest-prize-pack.tsx
 * ---------------------------------------------------------------------------
 * The weekly contest winner's free PRO pack, on the Packs page. A chip
 * under the page title opens it in place of the packs; it only shows while a
 * prize pack is still sealed. The contest notification links here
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
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';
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

/**
 * Sits among the chips under the page title. It was a banner above the packs,
 * and pushed the pack counter off a laptop screen (owner, 2026-12-28).
 */
export function ContestPrizePackChip({
  pack,
  onOpened,
}: {
  pack: ContestPrizePack;
  onOpened: (opening: PackOpening) => void;
}) {
  const { requestTurnstileToken } = useTurnstileChallenge();
  const { notify } = useToast();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);

  const open = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      const result = await withTurnstileStepUp(
        (token) => openContestPrizePack(pack.resultId, token),
        requestTurnstileToken,
      );
      onOpened(result.opening);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not open your prize pack.'));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, [pack.resultId, requestTurnstileToken, onOpened, notify]);

  // The label stays while the pack opens: a shorter one could move the chips around it.
  const Icon = pending ? Loader2 : Trophy;
  return (
    <button
      id={CONTEST_PRIZE_ANCHOR}
      type="button"
      onClick={() => void open()}
      disabled={pending}
      aria-busy={pending}
      title={`Your contest prize. You won ${pack.themeName}: 15 cards with PRO odds`}
      className="inline-flex shrink-0 scroll-mt-24 items-center gap-1 rounded-full bg-gradient-to-r from-amber-300 to-yellow-400 px-3 py-1 align-top text-xs font-bold text-amber-950 shadow-sm transition hover:brightness-110 disabled:opacity-70"
    >
      <Icon className={cn('h-3.5 w-3.5', pending && 'animate-spin')} aria-hidden />
      Free PRO pack
    </button>
  );
}
