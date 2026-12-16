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
import { Crown } from 'lucide-react';

import { listPendingProGifts, revealProGifts, type PendingProGift } from '@/lib/api-client';
import { giftDurationLabel } from '@/lib/pro-gifts';

import { GiftArt } from './gift-art';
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
      className="overflow-hidden p-0"
    >
      <div className="!mt-0 bg-gradient-to-b from-slate-900 to-slate-800">
        <GiftArt months={gift.months} forLabel="you" className="h-auto w-full" />
      </div>
      <div className="space-y-4 px-6 pb-6 text-center">
        <h2 className="text-xl font-extrabold text-ink">Surprise! 🎁</h2>
        <p className="text-sm leading-relaxed text-ink-secondary">
          <strong className="text-ink">{gift.fromUsername}</strong> gifted you{' '}
          <strong className="text-ink">{giftDurationLabel(gift.months)}</strong> of WikiDecks PRO.
          It&apos;s already active, until {until}.
        </p>
        {gift.note ? (
          <blockquote className="rounded-xl bg-amber-400/10 px-4 py-3 text-sm italic text-ink-body ring-1 ring-inset ring-amber-400/25">
            “{gift.note}”
          </blockquote>
        ) : null}
        <button
          type="button"
          onClick={close}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--pro-action-bg)] px-4 py-3 text-sm font-bold text-[var(--pro-action-text)] ring-1 ring-inset ring-[var(--pro-action-border)] transition-colors hover:bg-[var(--pro-action-hover)]"
        >
          <Crown className="h-4 w-4" aria-hidden />
          Start playing with PRO
        </button>
      </div>
    </ModalShell>
  );
}
