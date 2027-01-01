'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { PackageOpen } from 'lucide-react';

import { getOwnedCardCount } from '@/lib/api-client';
import type { DisplayCard } from '@/lib/card-types';
import { GUEST_PACK_PATH } from '@/lib/guest-pack';
import { useKnownPlayer } from '@/lib/known-player';

import { EarlyLink } from './early-link';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';

/** Loaded on demand: most people who open a shared link have no account. */
const CardDetailsModal = dynamic(
  () => import('./cards/card-details-modal').then((mod) => mod.CardDetailsModal),
  { loading: () => null },
);

/** Straight to a pack, before any account: a form is a lot to ask of someone who only saw a card. */
export function StartPlayingLink() {
  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-2 sm:w-auto">
      <EarlyLink
        className="btn-primary w-full px-6 py-3 text-base sm:w-auto"
        href={GUEST_PACK_PATH}
      >
        <PackageOpen className="h-5 w-5" aria-hidden />
        Open your first pack
      </EarlyLink>
      <p className="text-sm text-ink-muted">No account needed.</p>
    </div>
  );
}

/**
 * Calls to action on the public card page. Read from the client session so
 * the page itself stays the same for everyone and can be served from cache.
 */
export function CardPageActions({ card }: { card: DisplayCard }) {
  const { status } = useSession();
  // A slow connection: this browser's player is offered their own buttons at once.
  const known = useKnownPlayer();
  const signedIn = status === 'authenticated';
  const { isPro } = usePlayer();
  const { notify } = useToast();
  const [owned, setOwned] = useState<number | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    getOwnedCardCount(card.id)
      .then(({ count }) => current && setOwned(count))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [card.id, signedIn]);

  if (!signedIn && !(status === 'loading' && known)) return <StartPlayingLink />;
  return (
    <div className="space-y-4">
      {owned !== null ? (
        <p className="text-sm font-medium text-ink">
          {owned === 0
            ? 'Not in your collection yet'
            : `In your collection: ${owned} ${owned === 1 ? 'copy' : 'copies'}`}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-center gap-3 md:justify-start">
        <button type="button" className="btn-primary" onClick={() => setShowDetails(true)}>
          Card details
        </button>
        <Link className="btn-ghost" href="/pack">
          Open packs
        </Link>
      </div>
      {showDetails ? (
        <CardDetailsModal
          card={card}
          owner={null}
          isPro={isPro}
          portal
          notify={notify}
          onClose={() => setShowDetails(false)}
          onChanged={() => undefined}
        />
      ) : null}
    </div>
  );
}
