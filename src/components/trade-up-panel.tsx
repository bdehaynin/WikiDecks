'use client';

/**
 * components/trade-up-panel.tsx
 * ---------------------------------------------------------------------------
 * Trade-up crafting: fuse N copies of one rarity into 1 of the next, with
 * the price scaling by tier (4 Common to Uncommon, 6 Uncommon to Rare,
 * 10 Rare to Super Rare, 15 Super Rare to Ultra Rare, 25 Ultra Rare to
 * Legendary).
 *
 * The panel reads the whole collection, page by page, and groups the
 * player's unlocked copies by rarity (auction-escrowed
 * copies are excluded - crafting them would strand escrow) and auto-picks
 * the first N of the selected rarity. When the inputs share a collection
 * tag the panel names the inheritance up front; the server re-derives it
 * anyway, so a forged client claim steers nothing.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpCircle, FlaskConical, Loader2 } from 'lucide-react';

import { sharedCollectionTag } from '@/lib/cards/variants';
import {
  ApiError,
  errorMessage,
  tradeUpBulkCraft,
  tradeUpCraft,
  type CollectionCard,
  type TradeUpBulkResult,
  type TradeUpResult,
} from '@/lib/api-client';
import { RARITY_CODES, RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { getWholeCollection } from '@/lib/whole-collection';
import { formatNumber } from '@/lib/format';

import { ConfirmDialog } from './confirm-dialog';
import { RarityFilterChip } from './rarity-filters';
import { useToast } from './toast-provider';
import { WikiCard } from './wiki-card';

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

export function TradeUpPanel({
  onCrafted,
  onDiscardCommons,
  discardCommonsBusy = false,
  discardCommonsDisabled = false,
}: {
  onCrafted: () => void;
  onDiscardCommons?: () => void;
  discardCommonsBusy?: boolean;
  discardCommonsDisabled?: boolean;
}) {
  const { notify } = useToast();
  const [cards, setCards] = useState<CollectionCard[] | null>(null);
  const [tier, setTier] = useState<RarityTier>('COMMON');
  const [result, setResult] = useState<TradeUpResult | null>(null);
  // Tier the last single craft consumed; the picker may move on afterwards.
  const [resultTier, setResultTier] = useState<RarityTier>('COMMON');
  const [bulkResult, setBulkResult] = useState<TradeUpBulkResult | null>(null);
  const [isCrafting, setIsCrafting] = useState(false);
  const [isBulking, setIsBulking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmSweep, setConfirmSweep] = useState(false);

  const loadPanel = useCallback(async () => {
    try {
      setCards(await getWholeCollection());
    } catch {
      setCards([]);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadPanel().finally(() => {
      if (cancelled) return;
    });
    return () => {
      cancelled = true;
    };
  }, [loadPanel]);

  // Favorites and copies held by an auction, trade or battle never craft.
  const groups = useMemo(() => {
    const map = new Map<RarityTier, CollectionCard[]>();
    for (const card of cards ?? []) {
      if (card.inAuction || card.isFavorite || card.lockReason) continue;
      const list = map.get(card.rarity) ?? [];
      list.push(card);
      map.set(card.rarity, list);
    }
    return map;
  }, [cards]);

  const eligible = useMemo(() => groups.get(tier) ?? [], [groups, tier]);
  const required = craftCountFor(tier);
  const inputs = eligible.slice(0, required);
  const canCraft = required > 0 && inputs.length === required;
  const successor = SUCCESSORS[tier] ?? null;
  const inherited = canCraft ? sharedCollectionTag(inputs.map((card) => card.categories)) : null;

  // Bulk selection: duplicate extras keep one copy per card on the shelf;
  // non-favorites sweep everything unlocked (leftovers stay). Floored to
  // whole groups of the tier's price.
  const floored = useCallback(
    (ids: string[]): string[] => {
      if (required <= 0) return [];
      return ids.slice(0, Math.floor(ids.length / required) * required);
    },
    [required],
  );

  const duplicateExtras = useMemo(() => {
    // A favorite or locked copy already keeps the card on the shelf.
    const available = new Set(eligible.map((card) => card.userCardId));
    const seen = new Set(
      (cards ?? []).filter((card) => !available.has(card.userCardId)).map((card) => card.id),
    );
    const extras: string[] = [];
    for (const card of eligible) {
      if (seen.has(card.id)) extras.push(card.userCardId);
      else seen.add(card.id);
    }
    return floored(extras);
  }, [cards, eligible, floored]);

  const nonFavorites = useMemo(
    () => floored(eligible.map((card) => card.userCardId)),
    [eligible, floored],
  );

  // Cards the non-favorites sweep would take out of the collection for good:
  // every copy the player owns is in the sweep. Counted against the whole
  // collection so a copy locked in an auction or trade still counts as kept.
  const sweepLastCopies = useMemo(() => {
    if (nonFavorites.length === 0) return 0;
    const owned = new Map<string, number>();
    for (const card of cards ?? []) owned.set(card.id, (owned.get(card.id) ?? 0) + 1);
    const swept = new Set(nonFavorites);
    const taken = new Map<string, number>();
    for (const card of eligible) {
      if (swept.has(card.userCardId)) taken.set(card.id, (taken.get(card.id) ?? 0) + 1);
    }
    let lost = 0;
    for (const [id, count] of taken) if ((owned.get(id) ?? 0) <= count) lost += 1;
    return lost;
  }, [cards, eligible, nonFavorites]);

  function sweepNonFavorites() {
    if (sweepLastCopies > 0) setConfirmSweep(true);
    else void bulkCraft(nonFavorites, 'Non-favorites traded up');
  }

  async function bulkCraft(ids: string[], label: string) {
    if (ids.length === 0 || isBulking || isCrafting) return;
    setIsBulking(true);
    setError(null);
    setResult(null);
    setBulkResult(null);
    try {
      const outcome = await tradeUpBulkCraft(ids);
      setBulkResult(outcome);
      notify(
        `${label}: ${outcome.craftCount} craft${outcome.craftCount === 1 ? '' : 's'}, ${outcome.consumedCount} copies consumed.`,
        'success',
      );
      await loadPanel();
      onCrafted();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not complete the bulk trade-up.');
      setError(message);
      notify(message);
    } finally {
      setIsBulking(false);
    }
  }

  async function craft() {
    if (!canCraft || isCrafting) return;
    setIsCrafting(true);
    setError(null);
    setResult(null);
    setBulkResult(null);
    try {
      const outcome = await tradeUpCraft(inputs.map((card) => card.userCardId));
      setResult(outcome);
      setResultTier(tier);
      notify(
        outcome.inheritedTag
          ? `Crafted ${outcome.reward.displayTitle} from the ${outcome.inheritedTag} collection.`
          : `Crafted ${outcome.reward.displayTitle}.`,
        'success',
      );
      // Refresh the picker so counts and inputs drop the consumed copies.
      await loadPanel();
      onCrafted();
    } catch (cause) {
      // The copies on screen may be stale (crafted elsewhere); reload them.
      void loadPanel();
      const message =
        cause instanceof ApiError && cause.status === 409
          ? errorMessage(cause, 'Those copies cannot be crafted right now.')
          : errorMessage(cause, 'Could not complete the trade-up.');
      setError(message);
      notify(message);
    } finally {
      setIsCrafting(false);
    }
  }

  return (
    <section aria-label="Trade-up crafting" className="panel space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[12rem] flex-1">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
            <FlaskConical className="h-4 w-4 text-violet-400" aria-hidden />
            Trade-up crafting
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Trade copies for one card of the next rarity. Matching collection tags carry through;
            mixed tags draw a reward from the global pool.
          </p>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-surface-border">
        <table className="w-full text-left text-xs" data-testid="trade-up-requirements">
          <thead className="bg-surface-sunken text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Input copies
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Reward
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {RARITY_TIERS.filter((entry) => SUCCESSORS[entry]).map((entry) => (
              <tr key={entry}>
                <td className="px-3 py-2 text-ink-secondary">
                  <span className="font-mono tabular-nums text-ink">{CRAFT_COUNTS[entry]}</span>{' '}
                  {RARITY_LABELS[entry]} copies
                </td>
                <td className="px-3 py-2 font-medium text-emerald-700 dark:text-emerald-300">
                  1 {RARITY_LABELS[SUCCESSORS[entry] as RarityTier]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div
        className="grid auto-cols-fr grid-flow-col gap-1.5 sm:flex sm:flex-wrap sm:gap-2"
        role="group"
        aria-label="Input rarity"
      >
        {RARITY_TIERS.filter((entry) => SUCCESSORS[entry]).map((entry) => {
          const count = groups.get(entry)?.length ?? 0;
          return (
            <RarityFilterChip
              key={entry}
              tier={entry}
              active={tier === entry}
              label={`${RARITY_LABELS[entry]} (${count})`}
              shortLabel={`${RARITY_CODES[entry]} ${count}`}
              onClick={() => setTier(entry)}
            />
          );
        })}
      </div>

      {groups.size > 0 &&
      RARITY_TIERS.filter((entry) => SUCCESSORS[entry]).every(
        (entry) => (groups.get(entry)?.length ?? 0) === 0,
      ) ? (
        <p role="note" className="text-xs text-slate-500">
          No craftable sets right now - Legendary cards are already the highest rarity and cannot be
          fused further.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-sunken p-3 ring-1 ring-surface-border">
        <p className="min-w-[12rem] flex-1 text-xs text-ink-muted">
          {cards === null ? (
            'Loading your collection…'
          ) : canCraft ? (
            <>
              Crafting {inputs.length} {RARITY_LABELS[tier]} → 1{' '}
              {successor ? RARITY_LABELS[successor as RarityTier] : ''}{' '}
              {inherited ? (
                <>
                  from <span className="text-ink-body">{inherited}</span>
                </>
              ) : (
                'from the global pool'
              )}
              .
            </>
          ) : (
            <>
              Need {required - inputs.length} more {RARITY_LABELS[tier]} ({required} per craft).
            </>
          )}
        </p>
        <button
          type="button"
          onClick={() => void craft()}
          disabled={!canCraft || isCrafting}
          className="btn-primary"
        >
          {isCrafting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <ArrowUpCircle className="h-4 w-4" aria-hidden />
          )}
          {isCrafting ? 'Crafting…' : 'Trade up'}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void bulkCraft(duplicateExtras, 'Duplicates traded up')}
          disabled={duplicateExtras.length === 0 || isBulking || isCrafting}
          className="btn-ghost"
          title={
            duplicateExtras.length === 0
              ? 'Not enough available duplicates at this rarity'
              : `Trade up ${duplicateExtras.length} duplicate copies`
          }
        >
          {isBulking ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <ArrowUpCircle className="h-4 w-4" aria-hidden />
          )}
          Trade up all duplicates ({duplicateExtras.length})
        </button>
        <button
          type="button"
          onClick={sweepNonFavorites}
          disabled={nonFavorites.length === 0 || isBulking || isCrafting}
          className="btn-ghost"
          title={
            nonFavorites.length === 0
              ? 'Not enough available non-favorite cards at this rarity'
              : `Trade up ${nonFavorites.length} non-favorited copies`
          }
        >
          {isBulking ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <ArrowUpCircle className="h-4 w-4" aria-hidden />
          )}
          Trade up non-favorites ({nonFavorites.length})
        </button>
        {onDiscardCommons ? (
          <button
            type="button"
            onClick={onDiscardCommons}
            disabled={discardCommonsBusy || discardCommonsDisabled || isBulking || isCrafting}
            className="btn-ghost text-red-700 dark:text-red-300"
          >
            {discardCommonsBusy ? 'Checking cards…' : 'Discard non-favorite Commons'}
          </button>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {bulkResult ? (
        <div className="space-y-2">
          <p role="status" className="text-center text-sm text-ink-secondary">
            {bulkResult.craftCount} new card{bulkResult.craftCount === 1 ? '' : 's'} from{' '}
            {bulkResult.consumedCount} copies
          </p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {bulkResult.crafts.map((craft, index) => (
              <li key={`${craft.reward.id}-${index}`}>
                <WikiCard
                  card={{
                    ...craft.reward,
                    isFavorite: false,
                    acquiredAt: null,
                    degraded: [],
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {confirmSweep ? (
        <ConfirmDialog
          title="Trade up your non-favorites?"
          confirmLabel={`Trade up ${formatNumber(nonFavorites.length)} cards`}
          danger
          onCancel={() => setConfirmSweep(false)}
          onConfirm={() => {
            setConfirmSweep(false);
            void bulkCraft(nonFavorites, 'Non-favorites traded up');
          }}
        >
          <p>
            This trades {formatNumber(nonFavorites.length)} {RARITY_LABELS[tier]} copies for{' '}
            {formatNumber(nonFavorites.length / required)}{' '}
            {successor ? RARITY_LABELS[successor as RarityTier] : 'new'}{' '}
            {nonFavorites.length / required === 1 ? 'card' : 'cards'}.
          </p>
          <p className="mt-2">
            {sweepLastCopies === 1
              ? '1 of these cards is your only copy, so it will leave your collection.'
              : `${formatNumber(sweepLastCopies)} of these cards are your only copy, so they will leave your collection.`}{' '}
            Favorite a card to keep it out of trade-ups.
          </p>
        </ConfirmDialog>
      ) : null}

      {result ? (
        <div className="space-y-2">
          <p role="status" className="text-center text-sm text-ink-secondary">
            You traded {result.consumedCount} {RARITY_LABELS[resultTier]} card
            {result.consumedCount === 1 ? '' : 's'} for 1 {result.reward.rarityLabel} card:{' '}
            <span className="font-semibold text-ink">{result.reward.displayTitle}</span>{' '}
            <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
              ({formatNumber(result.reward.power)} power)
            </span>
          </p>
          <div className="mx-auto max-w-[19rem]">
            <WikiCard
              card={{
                ...result.reward,
                isFavorite: false,
                acquiredAt: null,
                degraded: [],
              }}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
