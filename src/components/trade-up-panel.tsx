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
 * N copies of the selected rarity, duplicates first. The price list doubles as the rarity
 * picker. When the inputs share a category the panel names it, since the
 * reward then comes from that category; the server re-derives it anyway, so
 * a forged client claim steers nothing.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ArrowUpCircle, FlaskConical, Loader2, Package } from 'lucide-react';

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
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { getWholeCollection } from '@/lib/whole-collection';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { RARITY_TEXT } from '@/lib/rarity-styles';

import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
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

/** Tiers that can be traded up, cheapest first (Legendary is the ceiling). */
const CRAFTABLE_TIERS = RARITY_TIERS.filter((entry) => SUCCESSORS[entry]);

export function TradeUpPanel() {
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
  const [loadFailed, setLoadFailed] = useState(false);
  const rewardRef = useRef<HTMLDivElement>(null);

  const loadPanel = useCallback(async () => {
    try {
      setCards(await getWholeCollection());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    void loadPanel();
  }, [loadPanel]);

  // On phones the new cards land below the fold, so bring them into view.
  useEffect(() => {
    if (result || bulkResult) {
      rewardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }, [result, bulkResult]);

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

  // Copies beyond the one that keeps each card in the collection.
  const extras = useMemo(() => {
    // A favorite or locked copy already keeps the card on the shelf.
    const available = new Set(eligible.map((card) => card.userCardId));
    const seen = new Set(
      (cards ?? []).filter((card) => !available.has(card.userCardId)).map((card) => card.id),
    );
    return eligible.filter((card) => {
      if (seen.has(card.id)) return true;
      seen.add(card.id);
      return false;
    });
  }, [cards, eligible]);

  // Duplicates go first, so a single trade-up only takes a last copy when
  // there are not enough of them.
  const inputs = useMemo(() => {
    const spare = new Set(extras);
    return [...extras, ...eligible.filter((card) => !spare.has(card))].slice(0, required);
  }, [eligible, extras, required]);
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

  const duplicateExtras = useMemo(
    () => floored(extras.map((card) => card.userCardId)),
    [extras, floored],
  );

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
    else void bulkCraft(nonFavorites);
  }

  async function bulkCraft(ids: string[]) {
    if (ids.length === 0 || isBulking || isCrafting) return;
    setIsBulking(true);
    setError(null);
    setResult(null);
    setBulkResult(null);
    try {
      const outcome = await tradeUpBulkCraft(ids);
      setBulkResult(outcome);
      notify(`${outcome.craftCount} new card${outcome.craftCount === 1 ? '' : 's'}.`, 'success');
      await loadPanel();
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

  if (cards === null) {
    return loadFailed ? (
      <EmptyState
        title="Could not load your cards"
        action={
          <button type="button" onClick={() => void loadPanel()} className="btn-primary">
            Try again
          </button>
        }
      />
    ) : (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Loading your cards</span>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <EmptyState
        icon={<FlaskConical className="h-9 w-9 text-slate-600" aria-hidden />}
        title="No cards to trade up yet"
        action={
          <Link href="/pack" className="btn-primary">
            <Package className="h-4 w-4" aria-hidden />
            Open packs
          </Link>
        }
      />
    );
  }

  const busy = isCrafting || isBulking;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
      <section aria-label="Trade up" className="panel space-y-4 p-4 sm:p-5">
        <div>
          <p className="mb-1.5 pr-3 text-right text-xs text-ink-muted" aria-hidden>
            Available
          </p>
          <div role="group" aria-label="Rarity to trade up" className="space-y-1.5">
            {CRAFTABLE_TIERS.map((entry) => {
              const next = SUCCESSORS[entry] as RarityTier;
              const count = groups.get(entry)?.length ?? 0;
              const active = tier === entry;
              return (
                <button
                  key={entry}
                  type="button"
                  onClick={() => setTier(entry)}
                  aria-pressed={active}
                  aria-label={`${CRAFT_COUNTS[entry]} ${RARITY_LABELS[entry]} for 1 ${RARITY_LABELS[next]}, ${count} available`}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-sm ring-1 ring-inset transition-colors',
                    active
                      ? 'bg-surface-sunken ring-2 ring-blue-500'
                      : 'ring-surface-border hover:bg-surface-sunken',
                  )}
                >
                  <span className={cn('whitespace-nowrap font-medium', RARITY_TEXT[entry])}>
                    {CRAFT_COUNTS[entry]} {RARITY_LABELS[entry]}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden />
                  <span className={cn('whitespace-nowrap font-medium', RARITY_TEXT[next])}>
                    1 {RARITY_LABELS[next]}
                  </span>
                  <span
                    className={cn(
                      'ml-auto font-mono tabular-nums',
                      count >= craftCountFor(entry) ? 'text-ink' : 'text-ink-muted',
                    )}
                  >
                    {formatNumber(count)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {inherited ? (
          <p className="text-xs text-ink-muted">
            Reward from <span className="text-ink-body">{inherited}</span>
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void craft()}
            disabled={!canCraft || busy}
            className="btn-primary col-span-2 min-h-11"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <ArrowUpCircle className="h-4 w-4" aria-hidden />
            )}
            Trade up
          </button>
          <button
            type="button"
            onClick={() => void bulkCraft(duplicateExtras)}
            disabled={duplicateExtras.length === 0 || busy}
            aria-label={`Trade up all duplicates (${duplicateExtras.length})`}
            className="btn-ghost min-h-11 px-2 text-xs sm:text-sm"
          >
            All duplicates ({formatNumber(duplicateExtras.length)})
          </button>
          <button
            type="button"
            onClick={sweepNonFavorites}
            disabled={nonFavorites.length === 0 || busy}
            aria-label={`Trade up all non-favorites (${nonFavorites.length})`}
            className="btn-ghost min-h-11 px-2 text-xs sm:text-sm"
          >
            All non-favorites ({formatNumber(nonFavorites.length)})
          </button>
        </div>

        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
          >
            {error}
          </p>
        ) : null}
      </section>

      <div ref={rewardRef} className="scroll-mb-28 scroll-mt-20">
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
        {result ? (
          <div className="space-y-2">
            <p role="status" className="text-center text-sm text-ink-secondary">
              {result.consumedCount} {RARITY_LABELS[resultTier]} traded for 1{' '}
              {result.reward.rarityLabel}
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
      </div>

      {confirmSweep ? (
        <ConfirmDialog
          title="Trade up your non-favorites?"
          confirmLabel={`Trade up ${formatNumber(nonFavorites.length)} cards`}
          danger
          onCancel={() => setConfirmSweep(false)}
          onConfirm={() => {
            setConfirmSweep(false);
            void bulkCraft(nonFavorites);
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
    </div>
  );
}
