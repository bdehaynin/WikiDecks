'use client';

import { useEffect, useState } from 'react';
import { Gavel, Loader2, X } from 'lucide-react';

import {
  createAuction,
  errorMessage,
  getAverageSalePrice,
  getCollection,
  type CollectionCard,
} from '@/lib/api-client';
import { formatWikicoins } from '@/lib/format';
import type { DisplayCard } from '@/lib/card-types';

import { WikicoinIcon } from './wikicoin-icon';

export function PackQuickListModal({ card, onClose }: { card: DisplayCard; onClose: () => void }) {
  const [copy, setCopy] = useState<Pick<CollectionCard, 'userCardId'> | null>(null);
  const [average, setAverage] = useState<{ count: number; average: number } | null>(null);
  const [startingBid, setStartingBid] = useState('50');
  const [durationHours, setDurationHours] = useState(72);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [listed, setListed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void Promise.all([
      card.userCardId
        ? Promise.resolve({
            cards: [
              {
                id: card.id,
                userCardId: card.userCardId,
                isFavorite: card.isFavorite,
                inAuction: false,
              },
            ],
          })
        : getCollection({ q: card.wikiTitle, limit: 500 }),
      getAverageSalePrice(card.id).catch(() => null),
    ])
      .then(([collection, result]) => {
        if (cancelled) return;
        const ownedCopy = collection.cards.find(
          (entry) => entry.id === card.id && !entry.inAuction && !entry.isFavorite,
        );
        setCopy(ownedCopy ?? null);
        setAverage(result);
        setStartingBid(String(result && result.average > 0 ? result.average : 50));
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause, 'Could not prepare this listing.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [card.id, card.wikiTitle, card.userCardId, card.isFavorite]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(startingBid);
    if (!copy || !Number.isInteger(amount) || amount < 1 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await createAuction({ userCardId: copy.userCardId, startingBid: amount, durationHours });
      setListed(true);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not list this card.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-3 sm:p-5"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="pack-list-title"
        className="w-full max-w-md rounded-2xl border border-surface-border bg-surface p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-300">
              Quick listing
            </p>
            <h2 id="pack-list-title" className="mt-1 text-lg font-bold text-white">
              {card.displayTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close listing"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-surface-raised hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-surface-border bg-surface-sunken p-3">
          <p className="text-xs font-medium text-slate-400">Average completed sale</p>
          <p className="mt-1 inline-flex items-center gap-2 text-lg font-bold text-amber-200">
            <WikicoinIcon />
            {average && average.count > 0
              ? formatWikicoins(average.average)
              : 'No completed sales yet'}
          </p>
          {average && average.count > 0 ? (
            <p className="mt-1 text-[11px] text-slate-500">
              Based on {average.count} completed auction{average.count === 1 ? '' : 's'}.
            </p>
          ) : null}
        </div>

        {loading ? (
          <div
            className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400"
            aria-busy="true"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Preparing your listing…
          </div>
        ) : listed ? (
          <div className="mt-4 space-y-4">
            <p
              role="status"
              className="rounded-xl border border-emerald-400/25 bg-emerald-400/10 p-4 text-sm text-emerald-100"
            >
              Your card is listed on the market. You can continue revealing this pack whenever
              you’re ready.
            </p>
            <button type="button" onClick={onClose} className="btn-primary w-full">
              Back to pack
            </button>
          </div>
        ) : error && !copy ? (
          <p role="alert" className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-200">
            {error}
          </p>
        ) : !copy ? (
          <p className="mt-4 rounded-lg bg-amber-400/10 p-3 text-sm text-amber-100">
            No listable copy is available. This card may already be listed or favorited.
          </p>
        ) : (
          <form onSubmit={(event) => void submit(event)} className="mt-4 space-y-4">
            <label className="block space-y-1.5 text-sm">
              <span className="text-slate-300">Starting bid</span>
              <span className="relative block">
                <input
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={startingBid}
                  onChange={(event) => setStartingBid(event.target.value)}
                  className="w-full rounded-xl border border-surface-border bg-surface-sunken py-2.5 pl-3 pr-28 text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">
                  wikicoins
                </span>
              </span>
            </label>
            <label className="block space-y-1.5 text-sm">
              <span className="text-slate-300">Auction duration</span>
              <select
                value={durationHours}
                onChange={(event) => setDurationHours(Number(event.target.value))}
                className="w-full rounded-xl border border-surface-border bg-surface-sunken px-3 py-2.5 text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value={24}>24 hours</option>
                <option value={72}>3 days</option>
                <option value={168}>7 days</option>
              </select>
            </label>
            {error ? (
              <p role="alert" className="text-sm text-red-300">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={onClose} className="btn-ghost flex-1">
                Keep opening
              </button>
              <button
                type="submit"
                disabled={submitting || Number(startingBid) < 1}
                className="btn-primary flex-1"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Gavel className="h-4 w-4" aria-hidden />
                )}
                {submitting ? 'Listing…' : 'List card'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
