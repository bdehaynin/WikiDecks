'use client';

/**
 * components/pack-odds-modal.tsx
 * ---------------------------------------------------------------------------
 * "How does it work?" dialog for the packs page (same shape as the Wiki
 * Masters one): where cards come from, what sets their rarity, how packs
 * stock and refill, then what the pack in the middle of the carousel holds
 * (its top pulls, album, guarantee and odds), which that pack's stage panel
 * draws into the window's slot: see `pack-help-context.tsx`. One window for
 * the whole page, so nothing is told twice.
 */

import { useState } from 'react';
import { CircleHelp } from 'lucide-react';

import { BOOSTER_CAP } from '@/lib/boosters';
import { STANDARD_BOOSTER_CARD_COUNT } from '@/lib/packs';
import { TIER_LIMITS } from '@/lib/pro';
import {
  RARITY_CODES,
  RARITY_PAGEVIEW_THRESHOLDS,
  RARITY_LABELS,
  type RarityTier,
} from '@/lib/scoring';
import { formatNumber } from '@/lib/format';

import { ModalShell } from './modal-shell';
import { usePackHelp } from './pack-help-context';
import { cardSkin } from './wiki-card';

const minutes = (ms: number) => ms / 60_000;

export interface PackOddsModalProps {
  /**
   * The rarity ladder that mints cards right now, rarest first: the active source index's
   * thresholds where there is one. Without it the window would show the fixed fallback
   * ladder, which can be ten times higher than the one cards are actually graded on.
   */
  thresholds?: ReadonlyArray<{ rarity: RarityTier; minPageviews: number }>;
}

export function PackOddsModal({ thresholds = RARITY_PAGEVIEW_THRESHOLDS }: PackOddsModalProps) {
  const [open, setOpen] = useState(false);
  const help = usePackHelp();
  const pack = help?.pack ?? null;
  const ladder = [...thresholds].reverse();

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={pack?.attention ? 'How does it work? A reward is ready' : 'How does it work?'}
        title="How does it work?"
        className="tap-area relative inline-flex rounded-full text-ink-accent transition-opacity hover:opacity-80"
      >
        <CircleHelp className="h-5 w-5" aria-hidden />
        {pack?.attention ? (
          <span
            aria-hidden
            className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400"
          />
        ) : null}
      </button>

      {open ? (
        <ModalShell
          title="How does it work?"
          onClose={() => setOpen(false)}
          wide
          inContent
          className="text-left"
        >
          <section aria-label="Rarity" className="space-y-2">
            <h3 className="text-sm font-bold text-ink">Rarity</h3>
            <p className="text-sm leading-relaxed text-ink-muted">
              Determined by the number of <strong className="text-ink">monthly views</strong> of the
              article on Wikipedia.
            </p>
            <ul className="grid grid-cols-[repeat(auto-fit,minmax(max(40%,min(9rem,100%)),1fr))] gap-2">
              {ladder.map((entry, index) => {
                const next = ladder[index + 1];
                return (
                  <li
                    key={entry.rarity}
                    className="flex items-center gap-2 rounded-xl bg-[var(--well)] px-3 py-2.5 text-xs text-ink-muted"
                  >
                    <span
                      title={RARITY_LABELS[entry.rarity]}
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold ${cardSkin(entry.rarity).pill}`}
                    >
                      {RARITY_CODES[entry.rarity]}
                    </span>
                    {entry.minPageviews === 0 && next
                      ? `< ${formatNumber(next.minPageviews)} views/month`
                      : `${formatNumber(entry.minPageviews)}+ views/month`}
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-label="Packs" className="space-y-2">
            <h3 className="text-sm font-bold text-ink">Packs</h3>
            <p className="text-sm leading-relaxed text-ink-muted">
              You hold up to <strong className="text-ink">{BOOSTER_CAP} packs</strong> at a time.
              Each Standard Booster holds{' '}
              <strong className="text-ink">{STANDARD_BOOSTER_CARD_COUNT} cards</strong>. A pack
              refills every{' '}
              <strong className="text-ink">
                {minutes(TIER_LIMITS.FREE.freePackCooldownMs)} minutes
              </strong>{' '}
              ({minutes(TIER_LIMITS.PRO.freePackCooldownMs)} with PRO).
            </p>
          </section>

          {pack ? (
            <section
              aria-label={pack.name}
              className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--well)] p-3"
            >
              <h3 className="text-base font-bold text-ink">{pack.name}</h3>
              <div ref={help?.setSlot} className="space-y-4" />
            </section>
          ) : null}

          <button type="button" onClick={() => setOpen(false)} className="btn-ghost w-full">
            Got it!
          </button>
        </ModalShell>
      ) : null}
    </>
  );
}
