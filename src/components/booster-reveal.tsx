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
 * Sealed pack (scissors cut) → foil tear → peeking cards → tactile flip
 * stack on the equipped mat (`PackOpeningExperience`) → full-grid summary
 * with a link out to the collection. A new `opening.seed` resets the whole
 * sequence.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BookMarked, Sparkles } from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import { RARITY_LABELS, rarityRank, type RarityTier } from '@/lib/scoring';

import { WikiCard } from './wiki-card';
import { PackOpeningExperience } from './pack-opening-experience';

interface BoosterRevealProps {
  /** The opening to reveal. Changing it resets the animation. */
  opening: PackOpening;
}

export function BoosterReveal({ opening }: BoosterRevealProps) {
  const [collected, setCollected] = useState(false);

  const total = opening.cards.length;

  // A new purchase is a new seed, so reset the reveal to the sealed pack.
  useEffect(() => {
    setCollected(false);
  }, [opening.seed]);

  const bestRarity = (() => {
    let best: RarityTier | null = null;
    for (const rarity of opening.deliveredRarities) {
      if (!best || rarityRank(rarity) > rarityRank(best)) best = rarity;
    }
    return best;
  })();

  if (total === 0) {
    return (
      <div className="panel p-8 text-center">
        <p className="text-sm text-slate-400">
          {opening.notice ?? 'No cards came out of this pack.'}
        </p>
      </div>
    );
  }

  if (!collected) {
    return <PackOpeningExperience opening={opening} onComplete={() => setCollected(true)} />;
  }

  return (
    <div className="space-y-6">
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
            · best pull <span className="font-medium text-white">{RARITY_LABELS[bestRarity]}</span>
          </span>
        ) : null}
      </div>

      {opening.downgraded ? (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          This pool has no cards at every rarity, so a few pulls came in below their rolled rarity.
          You are never given a rarer card than the published odds promise.
        </p>
      ) : null}

      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {opening.cards.map((card, cardIndex) => (
          <li key={`${opening.seed}-${card.id}-${cardIndex}`}>
            <WikiCard card={card} interactive={false} variant={opening.variants[cardIndex]} />
          </li>
        ))}
      </ul>

      <div className="flex justify-center">
        <Link href="/collection" className="btn-primary">
          <BookMarked className="h-4 w-4" aria-hidden />
          View in collection
        </Link>
      </div>
    </div>
  );
}
