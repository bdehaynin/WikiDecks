'use client';

/**
 * components/booster-reveal.tsx
 * ---------------------------------------------------------------------------
 * Animated reveal of an already-decided pack opening.
 *
 * This component is deliberately *presentational*: it performs no requests and
 * knows nothing about coins, sessions or purchase. The data arrives as a prop,
 * already computed by the server (see `pack-purchase-panel.tsx`, which owns the
 * paid flow), so the animation cannot desynchronise from what was actually
 * minted and nothing happens over the network mid-reveal.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { PackageOpen, Sparkles } from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import { RARITY_LABELS, rarityRank, type RarityTier } from '@/lib/scoring';

import { WikiCard } from './wiki-card';

interface BoosterRevealProps {
  /** The opening to reveal. Changing it resets the animation. */
  opening: PackOpening;
}

/** Milliseconds between each card's flip. */
const STAGGER_MS = 90;

export function BoosterReveal({ opening }: BoosterRevealProps) {
  const [revealedCount, setRevealedCount] = useState(0);

  // A new purchase is a new seed, so reset the reveal to the closed pack.
  useEffect(() => {
    setRevealedCount(0);
  }, [opening.seed]);

  const allRevealed = revealedCount >= opening.cards.length;

  const handleRevealNext = useCallback(() => {
    setRevealedCount((count) => Math.min(count + 1, opening.cards.length));
  }, [opening.cards.length]);

  const bestRarity = useMemo<RarityTier | null>(() => {
    let best: RarityTier | null = null;
    for (const rarity of opening.deliveredRarities) {
      if (!best || rarityRank(rarity) > rarityRank(best)) best = rarity;
    }
    return best;
  }, [opening.deliveredRarities]);

  if (opening.cards.length === 0) {
    return (
      <div className="panel p-8 text-center">
        <p className="text-sm text-slate-400">
          {opening.notice ?? 'No cards came out of this pack.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!allRevealed ? (
        <div className="flex flex-col items-center gap-4">
          <button
            type="button"
            onClick={handleRevealNext}
            className="flex h-56 w-40 flex-col items-center justify-center gap-3 rounded-xl border border-blue-500/40 bg-gradient-to-br from-blue-600/40 to-violet-700/30 shadow-card transition-transform hover:scale-[1.03]"
          >
            <PackageOpen className="h-10 w-10 text-white/80" aria-hidden />
            <span className="text-sm font-semibold text-white">{opening.pack.name}</span>
            <span className="text-xs text-white/60">
              Card {revealedCount + 1} of {opening.cards.length}
            </span>
          </button>
          <p className="text-xs text-slate-500">Click the pack to reveal the next card.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-400">
            <Sparkles className="h-4 w-4 text-amber-400" aria-hidden />
            <span>
              Opened <span className="font-medium text-white">{opening.pack.name}</span>
            </span>
            <span className="text-xs text-slate-600">seed</span>
            <code className="rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-xs text-slate-400">
              {opening.seed}
            </code>
            {bestRarity ? (
              <span>
                · best pull{' '}
                <span className="font-medium text-white">{RARITY_LABELS[bestRarity]}</span>
              </span>
            ) : null}
          </div>

          {opening.downgraded ? (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              This pool has no cards in every tier, so a few pulls came in below their rolled
              rarity. You are never given a rarer card than the published odds promise.
            </p>
          ) : null}

          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {opening.cards.map((card, index) => (
              <li key={`${opening.seed}-${card.id}-${index}`}>
                <WikiCard card={card} revealDelayMs={index * STAGGER_MS} interactive={false} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
