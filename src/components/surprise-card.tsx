'use client';

/**
 * components/surprise-card.tsx
 * ---------------------------------------------------------------------------
 * "Surprise me" on the Catalog: opens a random card, and another one from its
 * window for as long as the reader likes.
 */

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Loader2, Shuffle } from 'lucide-react';

import { errorMessage, getRandomCard } from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';

import { CardDetailsModal } from './cards/card-details-modal';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';

export function SurpriseCard() {
  const [card, setCard] = useState<DisplayCard | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const { isPro } = usePlayer();
  const { notify } = useToast();
  // A linked card followed from the window opens in the Catalog itself.
  const linked = Boolean(useSearchParams()?.get('card'));
  useEffect(() => {
    if (linked) setCard(null);
  }, [linked]);
  useEffect(
    () => () => {
      asked.current += 1;
    },
    [],
  );

  async function surprise() {
    if (busy) return;
    const id = ++asked.current;
    setBusy(true);
    try {
      const next = (await getRandomCard()).card;
      if (id === asked.current) setCard(next);
    } catch (cause) {
      if (id === asked.current) notify(errorMessage(cause, 'Could not load a card.'), 'error');
    } finally {
      if (id === asked.current) setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void surprise()}
        aria-disabled={busy || undefined}
        className="btn-ghost"
      >
        {busy && !card ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <Shuffle className="h-4 w-4" aria-hidden />
        )}
        Surprise me
      </button>
      {card ? (
        <CardDetailsModal
          card={card}
          owner={null}
          isPro={isPro}
          onClose={() => {
            // An answer still on its way must not open the window again.
            asked.current += 1;
            setBusy(false);
            setCard(null);
          }}
          onChanged={() => {}}
          notify={notify}
          onAnother={() => void surprise()}
          loadingAnother={busy}
          portal
        />
      ) : null}
    </>
  );
}
