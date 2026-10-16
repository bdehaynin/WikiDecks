'use client';

/**
 * components/booster-reveal.tsx
 * ---------------------------------------------------------------------------
 * Step-by-step card reveal for an already-decided pack opening.
 *
 * This component is deliberately *presentational*: it performs no requests and
 * knows nothing about coins, sessions or purchase. The data arrives as a prop,
 * already computed by the server (see `pack-purchase-panel.tsx`, which owns
 * the paid flow), so the animation cannot desynchronise from what was actually
 * minted and nothing happens over the network mid-reveal.
 *
 * ## Flow
 *
 * Sealed pack (auto cut) → foil tear → peeking cards → stacked browser with
 * arrows and dots on the equipped mat (`PackOpeningExperience`). Stepping
 * past the final card fires `onDone` (usually back to the booster stage).
 * There is no summary grid: the stack shows every pull face-up, so a second
 * big-card layout would only push the page into scrolling. A new
 * `opening.seed` resets the whole sequence.
 */

import type { PackOpening } from '@/lib/packs';

import { PackOpeningExperience } from './pack-opening-experience';

interface BoosterRevealProps {
  /** The opening to reveal. Changing it resets the animation. */
  opening: PackOpening;
  /** Account scope for restoring this player's unfinished opening. */
  userId?: string | null;
  /** Fired when the viewer steps past the final card. */
  onDone?: () => void;
}

export function BoosterReveal({ opening, userId, onDone }: BoosterRevealProps) {
  const total = opening.cards.length;

  if (total === 0) {
    return (
      <div className="panel p-8 text-center">
        <p className="text-sm text-slate-400">
          {opening.notice ?? 'No cards came out of this pack.'}
        </p>
      </div>
    );
  }

  return <PackOpeningExperience opening={opening} userId={userId} onComplete={() => onDone?.()} />;
}
