'use client';

/**
 * components/pro-gift-reveal.tsx
 * ---------------------------------------------------------------------------
 * The surprise a friend's PRO gift leaves for its recipient: on the first
 * signed-in page load after the gift was paid, a popup says who sent it, how
 * long it lasts and their note. Opening it marks the gift revealed on the
 * server, so it shows once across devices.
 */

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Crown, Gift } from 'lucide-react';

import { listPendingProGifts, revealProGifts, type PendingProGift } from '@/lib/api-client';
import { giftDurationLabel } from '@/lib/pro-gifts';

import { GiftArt, PRO_CTA, PRO_FOIL, PRO_HOLO_SURFACE, PRO_PILL } from './gift-art';
import { ModalShell } from './modal-shell';
import { usePlayer } from './player-provider';

export function ProGiftReveal() {
  const { status } = useSession();
  const { refresh } = usePlayer();
  const [gifts, setGifts] = useState<PendingProGift[]>([]);

  useEffect(() => {
    if (status !== 'authenticated') return;
    let cancelled = false;
    void listPendingProGifts()
      .then((result) => {
        if (!cancelled && result.gifts.length > 0) {
          setGifts(result.gifts);
          void refresh();
        }
      })
      .catch(() => {
        /* A missed surprise shows on the next visit. */
      });
    return () => {
      cancelled = true;
    };
  }, [status, refresh]);

  const gift = gifts[0];
  if (!gift) return null;

  const close = () => {
    void revealProGifts([gift.id]).catch(() => {
      /* Retried on the next visit. */
    });
    setGifts((current) => current.slice(1));
  };
  const until = new Date(gift.endsAt).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <ModalShell
      title={`${gift.fromUsername} gifted you PRO`}
      onClose={close}
      bare
      inContent
      className={`overflow-hidden border-amber-500/40 p-0 dark:border-amber-400/30 ${PRO_HOLO_SURFACE}`}
    >
      <div aria-hidden className={PRO_FOIL} />
      <GiftArt months={gift.months} forLabel="you" className="relative !mt-0 h-auto w-full" />
      <div className="relative space-y-3 px-6 pb-6 text-center">
        <span className={`${PRO_PILL} px-3 py-1 text-xs`}>
          <Gift className="h-3.5 w-3.5" aria-hidden />A gift from {gift.fromUsername}
        </span>
        <h2 className="font-display text-2xl font-bold text-[var(--ink)]">
          Surprise, you have PRO!
        </h2>
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          <strong className="font-semibold text-[var(--ink)]">{gift.fromUsername}</strong> gifted
          you{' '}
          <strong className="font-semibold text-[var(--ink)]">
            {giftDurationLabel(gift.months)}
          </strong>{' '}
          of WikiDecks PRO. It&apos;s already active, until {until}.
        </p>
        {gift.note ? (
          <blockquote className="rounded-xl border border-[var(--border)] bg-[var(--well)] px-4 py-3 text-sm italic text-[var(--text)] shadow-[var(--shadow-well)]">
            “{gift.note}”
          </blockquote>
        ) : null}
        <div className="pt-2">
          <button type="button" onClick={close} className={PRO_CTA}>
            <Crown className="h-5 w-5" aria-hidden />
            Start playing with PRO
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
