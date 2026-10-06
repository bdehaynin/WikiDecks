'use client';

import { useCallback, useMemo, useState, useTransition } from 'react';
import { PackageOpen, RotateCw, Sparkles } from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import { RARITY_LABELS, rarityRank, type RarityTier } from '@/lib/scoring';

import { WikiCard } from './wiki-card';

interface BoosterRevealProps {
  /** Opening computed on the server for the first render. */
  initialOpening: PackOpening;
}

/** Milliseconds between each flip in the staggered reveal. */
const STAGGER_MS = 90;

/**
 * Animated pack opening.
 *
 * The reveal animates data the server has *already* computed and sent down, so
 * no request happens mid-animation and the sequence cannot desynchronise or be
 * tampered with.
 *
 * "Open another" re-runs the same server endpoint (`/api/packs/open`) with a
 * fresh seed. It is a preview path, not a purchase path: see the trust note in
 * `lib/packs.ts`.
 */
export function BoosterReveal({ initialOpening }: BoosterRevealProps) {
  const [opening, setOpening] = useState(initialOpening);
  const [revealedCount, setRevealedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const allRevealed = revealedCount >= opening.cards.length;

  const handleRevealNext = useCallback(() => {
    setRevealedCount((count) => Math.min(count + 1, opening.cards.length));
  }, [opening.cards.length]);

  const handleReroll = useCallback(() => {
    setError(null);
    startTransition(async () => {
      try {
        const response = await fetch(
          `/api/packs/open?packId=${encodeURIComponent(opening.pack.id)}`,
          { cache: 'no-store' },
        );
        if (!response.ok) {
          const detail = await response.json().catch(() => null);
          throw new Error(detail?.error ?? `Request failed with status ${response.status}`);
        }
        const next = (await response.json()) as PackOpening;
        setOpening(next);
        setRevealedCount(0);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not open a pack.');
      }
    });
  }, [opening.pack.id]);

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
        <p className="text-sm text-slate-400">{opening.notice ?? 'No cards are available yet.'}</p>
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-400">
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
            </p>

            <button type="button" onClick={handleReroll} disabled={isPending} className="btn-ghost">
              <RotateCw className={`h-4 w-4 ${isPending ? 'animate-spin' : ''}`} aria-hidden />
              {isPending ? 'Opening…' : 'Open another'}
            </button>
          </div>

          {opening.downgraded ? (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              This pool has no cards in every tier, so a few pulls came in below their rolled
              rarity. You are never given a rarer card than the published odds promise.
            </p>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
            >
              {error}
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
