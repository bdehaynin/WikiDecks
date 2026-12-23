'use client';

/**
 * components/cards/linked-cards.tsx
 * ---------------------------------------------------------------------------
 * "Linked cards" in the card inspector: other cards whose Wikipedia articles
 * link to this one, owned ones first. It turns the collection into a web of
 * related articles, and gives a reason to hunt the missing neighbours.
 *
 * Folded by default to one line with the count: the full list can run to a
 * dozen chips, which buried the rest of the inspector on a phone.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftRight, Check, ChevronDown, Network } from 'lucide-react';

import { getLinkedCards, type LinkedCards } from '@/lib/api-client';
import { directionLabel, LINKED_ATTACK_BONUS } from '@/lib/linked-cards';
import { RarityLabel } from '../rarity-badge';

export function LinkedCardsSection({ cardId }: { cardId: string }) {
  const [open, setOpen] = useState(false);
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

  const data = current?.data ?? null;
  const more = data ? data.total - data.cards.length : 0;

  return (
    <section aria-label="Linked cards">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={!data}
        aria-expanded={open}
        aria-controls={`linked-cards-${cardId}`}
        className="flex w-full items-center gap-1.5 rounded-lg py-1 text-left text-xs font-semibold uppercase tracking-wide text-ink-muted transition-colors hover:text-ink disabled:cursor-default disabled:hover:text-ink-muted"
      >
        <Network className="h-3.5 w-3.5 shrink-0" aria-hidden />
        Linked cards
        <span className="font-normal normal-case tracking-normal">
          {data ? `· you own ${data.owned} of ${data.total}` : '…'}
        </span>
        {data ? (
          <ChevronDown
            className={`ml-auto h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden
          />
        ) : null}
      </button>
      {open && data ? (
        <div id={`linked-cards-${cardId}`} className="mt-2 space-y-2">
          <p className="text-xs text-ink-muted">
            Wikipedia articles that link to this one. In a battle deck, a card linked to another
            card of the deck gets +{Math.round(LINKED_ATTACK_BONUS * 100)}% attack.
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {data.cards.map((linked) => (
              <li key={linked.id}>
                <Link
                  prefetch={false}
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
          {more > 0 ? (
            <p className="text-xs text-ink-muted">
              {more} more linked card{more === 1 ? '' : 's'} in the catalog.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
