'use client';

/**
 * components/cards/linked-cards.tsx
 * ---------------------------------------------------------------------------
 * "Linked cards" in the card inspector: the cards whose Wikipedia articles are
 * closest to this one, owned ones first. It turns the collection into a web of
 * related articles, and gives a reason to hunt the missing neighbours.
 *
 * Folded by default to one line with the count: the full list can run to a
 * dozen chips, which buried the rest of the inspector on a phone.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, Network } from 'lucide-react';

import { getLinkedCards, type LinkedCards } from '@/lib/api-client';
import { catalogCardHref } from '@/lib/catalog-url-state';
import { LINKED_CARDS_SHOWN } from '@/lib/linked-cards';
import { stayInCatalog } from '../use-catalog-address';
import { RarityLabel } from '../rarity-badge';
import { LinkedCardsHelp } from './linked-cards-help';

export function LinkedCardsSection({ cardId }: { cardId: string }) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  /** The card whose whole list was asked for: another card starts short again. */
  const [allOf, setAllOf] = useState<string | null>(null);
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

  // The row sits at the bottom of the window, so its list would open out of sight.
  useEffect(() => {
    if (open) list.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  const current = state?.cardId === cardId ? state : null;
  // Quiet on failure or when nothing links: this is a bonus, not a core panel.
  if (current?.failed || current?.data?.total === 0) return null;

  const data = current?.data ?? null;
  const shown = data && allOf !== cardId ? data.cards.slice(0, LINKED_CARDS_SHOWN) : data?.cards;
  const more = data && shown ? data.cards.length - shown.length : 0;

  return (
    <section aria-label="Linked cards" className="py-1">
      {/* The "?" stays outside: in the middle of so small a button, it would take its taps. */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          disabled={!data}
          aria-expanded={open}
          aria-controls={`linked-cards-${cardId}`}
          className="inline-flex min-h-11 min-w-0 items-center gap-1.5 rounded-xl bg-surface-sunken px-2.5 py-1.5 text-left text-sm font-semibold text-ink-body ring-1 ring-surface-border transition-colors hover:text-ink disabled:cursor-default md:min-h-9"
        >
          <Network className="h-4 w-4 shrink-0" aria-hidden />
          Linked cards{' '}
          <span className="font-normal text-ink-muted">
            {data ? `· you own ${data.owned} of ${data.total}` : '…'}
          </span>
          {data ? (
            <ChevronDown
              className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden
            />
          ) : null}
        </button>
        <LinkedCardsHelp />
      </div>
      {open && data ? (
        <div
          ref={list}
          id={`linked-cards-${cardId}`}
          // Room for the Sell and Discard bar that covers the window's bottom on phones.
          className="mt-3 scroll-mb-4 space-y-2 max-md:scroll-mb-24"
        >
          <ul className="flex flex-wrap gap-1.5">
            {shown?.map((linked) => (
              <li key={linked.id}>
                <Link
                  prefetch={false}
                  href={catalogCardHref(linked)}
                  onClick={stayInCatalog}
                  title={linked.owned ? 'In your collection' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ring-1 transition-colors max-md:px-3 max-md:py-2 max-md:text-sm ${
                    linked.owned
                      ? 'bg-emerald-500/10 text-ink ring-emerald-500/40 hover:bg-emerald-500/20'
                      : 'bg-surface-sunken text-ink-secondary ring-surface-border hover:text-ink'
                  }`}
                >
                  {linked.owned ? <Check className="h-3 w-3" aria-hidden /> : null}
                  <span className="max-w-[14rem] truncate font-medium">{linked.displayTitle}</span>
                  <RarityLabel rarity={linked.rarity} className="text-[10px] uppercase" />
                </Link>
              </li>
            ))}
          </ul>
          {more > 0 ? (
            <button
              type="button"
              onClick={() => setAllOf(cardId)}
              className="rounded py-1 text-xs font-medium text-ink-secondary underline-offset-2 hover:text-ink hover:underline max-md:py-2.5 max-md:text-sm"
            >
              Show {more} more
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
