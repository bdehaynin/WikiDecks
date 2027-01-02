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
import type { PackCardFeed } from '@/lib/pack-card-feed';
import { useEffect } from 'react';
import { useSession } from 'next-auth/react';
import {
  beginPendingPackOpening,
  readPendingPackOpening,
  finishPendingPackOpening,
} from '@/lib/pack-opening-resume';

import { PackOpeningExperience } from './pack-opening-experience';

interface BoosterRevealProps {
  /** The opening to reveal. Changing it resets the animation. */
  opening: PackOpening;
  /** Fired when the viewer steps past the final card. */
  onDone?: () => void;
  /**
   * Set while the pack is still being built: the reveal starts at once and the
   * cards arrive through the feed. The owner saves the opening for resume once
   * it is complete, so nothing half-built is ever stored here.
   */
  feed?: PackCardFeed;
  /** Words for a button under the last card, beside the tick. */
  doneLabel?: string;
}

export function BoosterReveal({ opening, onDone, feed, doneLabel }: BoosterRevealProps) {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  useEffect(() => {
    if (
      !feed &&
      userId &&
      opening.cards.length &&
      readPendingPackOpening(userId)?.opening.seed !== opening.seed
    ) {
      beginPendingPackOpening(userId, opening);
    }
  }, [userId, opening, feed]);
  const finish = () => {
    finishPendingPackOpening(userId, opening.seed);
    onDone?.();
  };
  const total = opening.cards.length;

  if (total === 0) {
    return (
      <div className="panel flex flex-col items-center gap-4 p-8 text-center">
        <p className="text-sm text-ink-muted">
          {opening.notice ?? 'No cards came out of this pack.'}
        </p>
        {onDone ? (
          <button type="button" onClick={finish} className="btn-ghost">
            Back to packs
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <PackOpeningExperience
      opening={opening}
      userId={userId}
      onComplete={finish}
      feed={feed}
      doneLabel={doneLabel}
    />
  );
}
