'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpCircle, FlaskConical, Loader2 } from 'lucide-react';

import {
  errorMessage,
  getCollection,
  tradeUpBulkCraft,
  tradeUpCraft,
  type CollectionCard,
  type TradeUpBulkResult,
  type TradeUpResult,
} from '@/lib/api-client';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { cn } from '@/lib/cn';

import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';
import { ModalShell } from './modal-shell';

// Tier mirrors of `TRADE_UP_INPUT_COUNTS` / `TRADE_UP_SUCCESSORS` in
// `lib/server/crafting.ts` (pinned by `crafting.test.ts`). Duplicated
// rather than imported because the server module pulls in Prisma/pg, which
// cannot ship to the browser - and the route re-validates everything
// anyway, so drift fails closed.
const CRAFT_COUNTS: Record<string, number> = {
  COMMON: 4,
  PC: 6,
  RARE: 10,
  SUPER_RARE: 15,
  ULTRA_RARE: 25,
};

const SUCCESSORS: Record<string, string> = {
  COMMON: 'PC',
  PC: 'RARE',
  RARE: 'SUPER_RARE',
  SUPER_RARE: 'ULTRA_RARE',
  ULTRA_RARE: 'LEGENDARY',
};

/** Price of one craft of `tier` (0 when the tier cannot craft). */
function craftCountFor(tier: string): number {
  return CRAFT_COUNTS[tier] ?? 0;
}

/** Exported for the drift test in `lib/server/crafting.test.ts`. */
export const TRADE_UP_PANEL = { counts: CRAFT_COUNTS, successors: SUCCESSORS };

export function TradeUpPanel({ onCrafted }: { onCrafted: () => void }) {
  const { notify } = useToast();
  const [cards, setCards] = useState<CollectionCard[]>([]);
  const [total, setTotal] = useState(0);
  const [tier, setTier] = useState<RarityTier>('COMMON');
  const [selected, setSelected] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [review, setReview] = useState<{ ids: string[]; bulk: boolean } | null>(null);
  const [result, setResult] = useState<TradeUpResult | null>(null);
  const [bulkResult, setBulkResult] = useState<TradeUpBulkResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestLock = useRef(false);
  const generation = useRef(0);
  const required = craftCountFor(tier);
  const successor = SUCCESSORS[tier] as RarityTier;

  const loadPanel = useCallback(
    async (offset = 0) => {
      const version = ++generation.current;
      setLoading(true);
      try {
        const payload = await getCollection({ rarity: tier, limit: 60, offset, sort: 'name' });
        if (version !== generation.current) return;
        setCards((previous) => (offset ? [...previous, ...payload.cards] : payload.cards));
        setTotal(payload.filteredCount ?? payload.totalCount);
      } catch (cause) {
        if (version !== generation.current) return;
        setError(errorMessage(cause, 'Could not load your cards. Please try again.'));
        if (!offset) setCards([]);
      } finally {
        if (version === generation.current) setLoading(false);
      }
    },
    [tier],
  );

  useEffect(() => {
    setCards([]);
    setSelected([]);
    setReview(null);
    setPickerOpen(false);
    setError(null);
    setResult(null);
    setBulkResult(null);
    void loadPanel();
    return () => {
      generation.current += 1;
    };
  }, [loadPanel]);

  const eligible = useMemo(
    () =>
      cards.filter(
        (card) => card.rarity === tier && !card.inAuction && !card.lockReason && !card.isFavorite,
      ),
    [cards, tier],
  );
  const inputs = eligible.filter((card) => selected.includes(card.userCardId));
  const canCraft = required > 0 && inputs.length === required;
  const batch = (ids: string[]) =>
    ids.slice(0, Math.min(5, Math.floor(ids.length / required)) * required);
  const seen = new Set<string>();
  const duplicateExtras: string[] = [];
  for (const card of cards) {
    if (seen.has(card.id) && eligible.includes(card)) duplicateExtras.push(card.userCardId);
    seen.add(card.id);
  }
  const duplicates = batch(duplicateExtras);
  const available = batch(eligible.map((card) => card.userCardId));
  const reviewCards = cards.filter((card) => review?.ids.includes(card.userCardId));

  async function confirmTradeUp() {
    if (!review || requestLock.current) return;
    requestLock.current = true;
    setBusy(true);
    setError(null);
    setResult(null);
    setBulkResult(null);
    try {
      if (review.bulk) {
        const outcome = await tradeUpBulkCraft(review.ids);
        setBulkResult(outcome);
        notify(
          `You received ${outcome.craftCount} ${RARITY_LABELS[successor]} card${outcome.craftCount === 1 ? '' : 's'}.`,
          'success',
        );
      } else {
        const outcome = await tradeUpCraft(review.ids);
        setResult(outcome);
        notify(`You received ${outcome.reward.displayTitle}.`, 'success');
      }
      onCrafted();
    } catch (cause) {
      const message = errorMessage(cause, 'Trade-up could not be completed. Please try again.');
      setError(message);
      notify(message);
    } finally {
      // Never reuse input IDs, including after another tab changes inventory.
      setSelected([]);
      setReview(null);
      await loadPanel();
      setBusy(false);
      requestLock.current = false;
    }
  }

  return (
    <section aria-label="Trade-up crafting" className="panel space-y-4 p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
        <FlaskConical className="h-4 w-4 text-violet-400" aria-hidden /> Trade up
      </h2>
      <p className="text-sm text-slate-400">
        Choose cards to exchange for a random card of the next rarity. Rewards come from the full
        catalogue at that rarity. Favorite cards and cards in auctions, trades or battles are
        protected.
      </p>
      <div className="overflow-hidden rounded-xl border border-surface-border">
        <table className="w-full text-left text-xs" data-testid="trade-up-requirements">
          <thead className="bg-surface-sunken text-slate-400">
            <tr>
              <th scope="col" className="px-3 py-2">
                Cards to exchange
              </th>
              <th scope="col" className="px-3 py-2">
                You receive
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {RARITY_TIERS.filter((entry) => SUCCESSORS[entry]).map((entry) => (
              <tr key={entry}>
                <td className="px-3 py-2 text-slate-300">
                  {CRAFT_COUNTS[entry]} {RARITY_LABELS[entry]} copies
                </td>
                <td className="px-3 py-2 text-emerald-300">
                  1 {RARITY_LABELS[SUCCESSORS[entry] as RarityTier]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Input rarity">
        {RARITY_TIERS.filter((entry) => SUCCESSORS[entry]).map((entry) => (
          <button
            key={entry}
            type="button"
            disabled={busy}
            onClick={() => setTier(entry)}
            aria-pressed={tier === entry}
            className={cn(
              'rounded-full px-3 py-1 text-xs ring-1 ring-inset',
              tier === entry
                ? 'bg-white/10 text-white ring-slate-400'
                : 'text-slate-400 ring-surface-border',
            )}
          >
            {RARITY_LABELS[entry]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex-1 text-sm text-slate-400" role="status">
          {loading
            ? 'Loading your cards...'
            : `${inputs.length} of ${required} ${RARITY_LABELS[tier]} cards selected`}
        </p>
        <button
          type="button"
          className="btn-ghost"
          disabled={busy || loading}
          onClick={() => setPickerOpen(true)}
        >
          Choose cards
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={!canCraft || busy || loading}
          onClick={() => setReview({ ids: inputs.map((card) => card.userCardId), bulk: false })}
        >
          <ArrowUpCircle className="h-4 w-4" aria-hidden /> Trade up
        </button>
      </div>
      {inputs.length > 0 && (
        <ul className="flex flex-wrap gap-2 text-xs text-slate-300" aria-label="Selected cards">
          {inputs.map((card) => (
            <li key={card.userCardId} className="rounded-lg bg-surface-sunken px-3 py-2">
              {card.displayTitle}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-ghost"
          disabled={!duplicates.length || busy || loading}
          onClick={() => setReview({ ids: duplicates, bulk: true })}
        >
          Review duplicates ({duplicates.length})
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={!available.length || busy || loading}
          onClick={() => setReview({ ids: available, bulk: true })}
        >
          Review non-favorites ({available.length})
        </button>
      </div>
      <p className="text-xs text-slate-500">
        Batch actions use cards loaded in the picker, with up to 5 rewards at a time. Review the
        cards before confirming.
      </p>
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      {error && (
        <button
          type="button"
          className="btn-ghost"
          disabled={loading || busy}
          onClick={() => void loadPanel()}
        >
          Reload cards
        </button>
      )}
      {pickerOpen && (
        <ModalShell
          title="Choose cards to trade up"
          onClose={() => setPickerOpen(false)}
          className="max-w-5xl"
          wide
        >
          <p className="mb-4 text-sm text-slate-400">
            Select {required} {RARITY_LABELS[tier]} cards. {inputs.length} selected.
          </p>
          <div className="grid max-h-[55vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4">
            {eligible.map((card) => (
              <label
                key={card.userCardId}
                className="relative cursor-pointer rounded-xl border border-surface-border p-2 has-[:checked]:ring-2 has-[:checked]:ring-emerald-400"
              >
                <input
                  type="checkbox"
                  aria-label={`Select ${card.displayTitle}`}
                  checked={selected.includes(card.userCardId)}
                  disabled={!selected.includes(card.userCardId) && inputs.length >= required}
                  onChange={(event) =>
                    setSelected((previous) =>
                      event.target.checked
                        ? [...previous, card.userCardId]
                        : previous.filter((id) => id !== card.userCardId),
                    )
                  }
                  className="absolute right-3 top-3 z-10 h-5 w-5 accent-emerald-400"
                />
                <WikiCard card={card} tags={card.tags} action={null} />
              </label>
            ))}
          </div>
          {!eligible.length && !loading && (
            <p className="text-sm text-slate-400">
              No available {RARITY_LABELS[tier]} cards. Try another rarity.
            </p>
          )}
          <div className="mt-4 flex justify-between gap-2">
            {cards.length < total && (
              <button
                type="button"
                className="btn-ghost"
                disabled={loading}
                onClick={() => void loadPanel(cards.length)}
              >
                {loading ? 'Loading...' : 'Load more cards'}
              </button>
            )}
            <button
              type="button"
              className="btn-primary ml-auto"
              onClick={() => setPickerOpen(false)}
            >
              Done
            </button>
          </div>
        </ModalShell>
      )}
      {review && (
        <ModalShell
          title="Confirm trade-up"
          onClose={() => {
            if (!busy) setReview(null);
          }}
        >
          <p className="text-sm text-slate-300">
            Exchange these {review.ids.length} {RARITY_LABELS[tier]} cards for{' '}
            {review.ids.length / required} random {RARITY_LABELS[successor]} card
            {review.ids.length / required === 1 ? '' : 's'}? This cannot be undone.
          </p>
          <ul
            aria-label="Cards to exchange"
            className="my-4 max-h-64 space-y-1 overflow-y-auto text-sm text-slate-300"
          >
            {reviewCards.map((card) => (
              <li key={card.userCardId}>{card.displayTitle}</li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn-ghost"
              disabled={busy}
              onClick={() => setReview(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() => void confirmTradeUp()}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {busy ? 'Exchanging cards...' : 'Confirm trade-up'}
            </button>
          </div>
        </ModalShell>
      )}
      {result && (
        <div className="mx-auto max-w-[19rem] space-y-3">
          <p className="text-center text-sm text-emerald-300">
            You received {result.reward.displayTitle}
          </p>
          <WikiCard
            card={{ ...result.reward, isFavorite: false, acquiredAt: null, degraded: [] }}
          />
        </div>
      )}
      {bulkResult && (
        <div className="space-y-3">
          <p className="text-sm text-emerald-300">You received {bulkResult.craftCount} new cards</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {bulkResult.crafts.map((craft, index) => (
              <li key={index}>
                <WikiCard
                  card={{ ...craft.reward, isFavorite: false, acquiredAt: null, degraded: [] }}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
