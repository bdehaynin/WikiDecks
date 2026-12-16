'use client';

/**
 * components/cards/linked-cards.tsx
 * ---------------------------------------------------------------------------
 * "Linked cards" in the card inspector: other cards whose Wikipedia articles
 * link to this one, owned ones first. It turns the collection into a web of
 * related articles, and gives a reason to hunt the missing neighbours.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftRight, Check, Network } from 'lucide-react';

import { getLinkedCards, type LinkedCards } from '@/lib/api-client';
import { directionLabel } from '@/lib/linked-cards';
import { RarityLabel } from '../rarity-badge';

export function LinkedCardsSection({ cardId }: { cardId: string }) {
  const [state, setState] = useState<{
    cardId: string;
    data: LinkedCards | null;
    failed: boolean;
  } | null>(null);

  useEffect(() => {
    let live = true;
    // Through a promise so even a missing client degrades to "no section".
    Promise.resolve()
      .then(() => getLinkedCards(cardId))
      .then((data) => live && setState({ cardId, data, failed: false }))
      .catch(() => live && setState({ cardId, data: null, failed: true }));
    return () => {
      live = false;
    };
  }, [cardId]);

  const current = state?.cardId === cardId ? state : null;
  // Quiet on failure or when nothing links: this is a bonus, not a core panel.
  if (current?.failed || current?.data?.total === 0) return null;

  return (
    <section aria-label="Linked cards" className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
        <Network className="h-3.5 w-3.5" aria-hidden />
        Linked cards
        {current?.data ? (
          <span className="font-normal normal-case tracking-normal">
            · you own {current.data.owned} of {current.data.total}
          </span>
        ) : null}
      </h3>
      {!current ? (
        <p className="text-xs text-ink-muted">Looking for linked articles…</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {current.data!.cards.map((linked) => (
            <li key={linked.id}>
              <Link
                href={`/card/${linked.id}`}
                title={`${directionLabel(linked.direction)}${linked.owned ? ' · in your collection' : ''}`}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1 transition-colors ${
                  linked.owned
                    ? 'bg-emerald-500/10 text-ink ring-emerald-500/40 hover:bg-emerald-500/20'
                    : 'bg-surface-sunken text-ink-secondary ring-surface-border hover:text-ink'
                }`}
              >
                {linked.owned ? <Check className="h-3 w-3" aria-hidden /> : null}
                {linked.direction === 'both' ? (
                  <ArrowLeftRight className="h-3 w-3" aria-label="Linked both ways" />
                ) : null}
                <span className="max-w-[14rem] truncate font-medium">{linked.displayTitle}</span>
                <RarityLabel rarity={linked.rarity} className="text-[10px] uppercase" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {current?.data && current.data.total > current.data.cards.length ? (
        <p className="text-xs text-ink-muted">
          {current.data.total - current.data.cards.length} more linked card
          {current.data.total - current.data.cards.length === 1 ? '' : 's'} in the catalogue.
        </p>
      ) : null}
    </section>
  );
}
