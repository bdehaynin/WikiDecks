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
import { ArrowRight, ArrowUpCircle, FlaskConical, Loader2, Package, Sparkles } from 'lucide-react';

import { sharedCollectionTag } from '@/lib/cards/variants';
import {
  answerLost,
  ApiError,
  errorMessage,
  tradeUpBulkCraft,
  tradeUpCraft,
  type CollectionCard,
  type TradeUpBulkResult,
  type TradeUpResult,
  type TradeUpReward,
} from '@/lib/api-client';
import { RARITY_LABELS, RARITY_TIERS, type RarityTier } from '@/lib/scoring';
import { getWholeCollection } from '@/lib/whole-collection';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { RARITY_TEXT } from '@/lib/rarity-styles';

import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { LoadError } from './load-error';
import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';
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

/** Shiny copies go last, just after the cards a friend wants: used only when nothing else is left. */
function plainFirst(wanted: ReadonlySet<string>) {
  const rank = (card: CollectionCard) =>
    Number(card.variant.isShiny) * 2 + Number(wanted.has(card.id));
  return (a: CollectionCard, b: CollectionCard) => rank(a) - rank(b);
}

/** Exported for the drift test in `lib/server/crafting.test.ts`. */
export const TRADE_UP_PANEL = { counts: CRAFT_COUNTS, successors: SUCCESSORS };

/** Tiers that can be traded up, cheapest first (Legendary is the ceiling). */
const CRAFTABLE_TIERS = RARITY_TIERS.filter((entry) => SUCCESSORS[entry]);

/** Copies sent at a time, rounded to whole trade-ups: thousands at once would run out of time. */
const BULK_COPIES = 800;
/** New cards drawn at first after a bulk trade-up; a button shows more. */
const REWARDS_SHOWN = 60;

/** Trying again would use up more cards. */
const TRADE_UP_LOST =
  'The connection was lost. Your trade-up may have gone through: check your newest cards before you try again.';

/** The same card won several times takes one place, with a count. */
function stackRewards(crafts: TradeUpBulkResult['crafts']) {
  const stacks = new Map<
    string,
    { reward: TradeUpBulkResult['crafts'][number]['reward']; count: number }
  >();
  for (const { reward } of crafts) {
    const key = `${reward.id}-${reward.variant.isShiny}-${reward.variant.isFullArt}`;
    const stack = stacks.get(key);
    if (stack) stack.count += 1;
    else stacks.set(key, { reward, count: 1 });
  }
  return [...stacks].map(([key, stack]) => ({ key, ...stack }));
}

/** Same ribbon as on a pack: the player did not own this card yet. */
function NewRibbon({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'pointer-events-none inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-500 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-white shadow-lg ring-2 ring-white/80',
        className,
      )}
    >
      <Sparkles className="h-3 w-3" aria-hidden />
      New
    </span>
  );
}

/** The card just won, as the collection would list it. */
function newCopy(reward: TradeUpReward): CollectionCard | null {
  if (!reward.userCardId) return null;
  return {
    ...reward,
    userCardId: reward.userCardId,
    isFavorite: false,
    inAuction: false,
    acquiredAt: null,
    degraded: [],
    tags: [],
  };
}

export function TradeUpPanel() {
  const { notify } = useToast();
  const [cards, setCards] = useState<CollectionCard[] | null>(null);
  const [wanted, setWanted] = useState<ReadonlySet<string>>(new Set());
  const [tier, setTier] = useState<RarityTier>('COMMON');
  const [result, setResult] = useState<TradeUpResult | null>(null);
  // Tier the last single craft consumed; the picker may move on afterwards.
  const [resultTier, setResultTier] = useState<RarityTier>('COMMON');
  const [bulkResult, setBulkResult] = useState<TradeUpBulkResult | null>(null);
  const rewards = useMemo(() => stackRewards(bulkResult?.crafts ?? []), [bulkResult]);
  const [rewardsShown, setRewardsShown] = useState(REWARDS_SHOWN);
  const [isCrafting, setIsCrafting] = useState(false);
  const [isBulking, setIsBulking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<'one' | 'spares' | 'sweep' | null>(null);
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

  // The cards friends wish for. Trading up works without knowing them.
  useEffect(() => {
    getWholeCollection({ friendsWant: true }).then(
      (found) => setWanted(new Set(found.map((card) => card.id))),
      () => undefined,
    );
  }, []);

  /**
   * Take the used copies out and add the new ones. The whole collection of a player with thousands
   * of copies is megabytes: too much to read again after every trade-up.
   */
  async function applyTrade(used: readonly string[], rewards: readonly TradeUpReward[]) {
    const added = rewards.flatMap((reward) => newCopy(reward) ?? []);
    if (added.length < rewards.length) return loadPanel();
    const gone = new Set(used);
    setCards((current) => [
      ...(current ?? []).filter((card) => !gone.has(card.userCardId)),
      ...added,
    ]);
  }

  // On phones the new cards land below the fold, so bring them into view.
  useEffect(() => {
    if (result || bulkResult) {
      rewardRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
  }, [result, bulkResult]);

  // Favorites, showcase cards and copies held by an auction, trade or battle never craft.
  const groups = useMemo(() => {
    const map = new Map<RarityTier, CollectionCard[]>();
    for (const card of cards ?? []) {
      if (card.inAuction || card.isFavorite || card.lockReason || card.inShowcase) continue;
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
    // A shiny copy is never a spare: it is the one that stays.
    for (const card of eligible) if (card.variant.isShiny) seen.add(card.id);
    return eligible
      .filter((card) => {
        if (card.variant.isShiny) return false;
        if (seen.has(card.id)) return true;
        seen.add(card.id);
        return false;
      })
      .sort(plainFirst(wanted));
  }, [cards, eligible, wanted]);

  // Duplicates go first, so a single trade-up only takes a last copy when
  // there are not enough of them.
  const inputs = useMemo(() => {
    const spare = new Set(extras);
    const rest = eligible.filter((card) => !spare.has(card)).sort(plainFirst(wanted));
    return [...extras, ...rest].slice(0, required);
  }, [eligible, extras, required, wanted]);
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
    () => floored([...eligible].sort(plainFirst(wanted)).map((card) => card.userCardId)),
    [eligible, floored, wanted],
  );

  // What a trade-up would take that the player may miss: shiny copies, cards a friend
  // wants, and cards whose every copy goes. Counted against the whole collection, so a copy
  // locked in an auction or trade still counts as kept.
  const costOf = useCallback(
    (ids: string[]) => {
      const taken = new Set(ids);
      const going = eligible.filter((card) => taken.has(card.userCardId));
      const kept = new Set(
        (cards ?? []).filter((card) => !taken.has(card.userCardId)).map((card) => card.id),
      );
      const lost = new Map(
        going.filter((card) => !kept.has(card.id)).map((card) => [card.id, card]),
      );
      return {
        lost: [...lost.values()],
        shiny: going.filter((card) => card.variant.isShiny).length,
        wanted: new Set(going.flatMap((card) => (wanted.has(card.id) ? card.id : []))).size,
      };
    },
    [cards, eligible, wanted],
  );
  const inputIds = useMemo(() => inputs.map((card) => card.userCardId), [inputs]);
  const confirmIds =
    confirming === 'sweep' ? nonFavorites : confirming === 'spares' ? duplicateExtras : inputIds;
  const cost = useMemo(() => costOf(confirmIds), [confirmIds, costOf]);

  function sweepNonFavorites() {
    const { lost, shiny, wanted } = costOf(nonFavorites);
    if (lost.length > 0 || shiny > 0 || wanted > 0) setConfirming('sweep');
    else void bulkCraft(nonFavorites);
  }

  function craftOrAsk() {
    if (!canCraft || isCrafting) return;
    const { lost, shiny, wanted } = costOf(inputIds);
    if (lost.length > 0 || shiny > 0 || wanted > 0) setConfirming('one');
    else void craft();
  }

  async function bulkCraft(ids: string[]) {
    if (ids.length === 0 || isBulking || isCrafting) return;
    setIsBulking(true);
    setError(null);
    setResult(null);
    setBulkResult(null);
    try {
      const size = Math.max(1, Math.floor(BULK_COPIES / required)) * required;
      setRewardsShown(REWARDS_SHOWN);
      let done: TradeUpBulkResult | null = null;
      for (let start = 0; start < ids.length; start += size) {
        const part = await tradeUpBulkCraft(ids.slice(start, start + size));
        done = done
          ? {
              ...part,
              crafts: [...done.crafts, ...part.crafts],
              craftCount: done.craftCount + part.craftCount,
              consumedCount: done.consumedCount + part.consumedCount,
            }
          : part;
        // Shown as they come, so a later failure hides nothing already won.
        setBulkResult(done);
      }
      await applyTrade(
        ids,
        (done?.crafts ?? []).map((craft) => craft.reward),
      );
    } catch (cause) {
      const message = answerLost(cause)
        ? TRADE_UP_LOST
        : errorMessage(cause, 'Could not complete the bulk trade-up.');
      setError(message);
      notify(message);
      // The copies on screen may be stale (starred, listed or crafted elsewhere).
      void loadPanel();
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
      // Counts and inputs drop the consumed copies.
      await applyTrade(inputIds, [outcome.reward]);
    } catch (cause) {
      // The copies on screen may be stale (crafted elsewhere); reload them.
      void loadPanel();
      const message = answerLost(cause)
        ? TRADE_UP_LOST
        : cause instanceof ApiError && cause.status === 409
          ? errorMessage(cause, 'Those cards cannot be traded up right now.')
          : errorMessage(cause, 'Could not complete the trade-up.');
      setError(message);
      notify(message);
    } finally {
      setIsCrafting(false);
    }
  }

  if (cards === null) {
    return loadFailed ? (
      <LoadError message="Could not load your cards" onRetry={loadPanel} />
    ) : (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Loading your cards</span>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <EmptyState
        icon={<FlaskConical className="h-9 w-9 text-ink-muted" aria-hidden />}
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
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start">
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
                  aria-label={`${CRAFT_COUNTS[entry]} ${RARITY_LABELS[entry]} for 1 ${RARITY_LABELS[next]}, ${formatNumber(count)} available`}
                  className={cn(
                    'flex min-h-11 w-full flex-wrap items-center gap-2 rounded-xl px-3 text-left text-sm ring-1 ring-inset transition-colors',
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
            onClick={craftOrAsk}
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
            // One tap can take thousands of copies: more than one trade-up asks first.
            onClick={() =>
              duplicateExtras.length > required
                ? setConfirming('spares')
                : void bulkCraft(duplicateExtras)
            }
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
              {formatNumber(bulkResult.craftCount)} card{bulkResult.craftCount === 1 ? '' : 's'}{' '}
              from {formatNumber(bulkResult.consumedCount)} copies
            </p>
            <ul className="grid grid-cols-2 gap-x-3 gap-y-9 pt-7 sm:grid-cols-3">
              {rewards.slice(0, rewardsShown).map(({ key, reward, count }, index) => (
                <li
                  key={key}
                  className="relative motion-safe:animate-reveal-card"
                  style={{ animationDelay: `${Math.min(index, 8) * 90}ms` }}
                >
                  <WikiCard
                    card={{
                      ...reward,
                      isFavorite: false,
                      acquiredAt: null,
                      degraded: [],
                    }}
                  />
                  {reward.newToCollection ? (
                    <NewRibbon className="absolute bottom-full left-1/2 z-30 mb-1.5 -translate-x-1/2" />
                  ) : null}
                  {count > 1 ? (
                    <span className="absolute right-2 top-2 z-30 rounded-md bg-black/75 px-2 py-0.5 text-xs font-bold tabular-nums text-white">
                      ×{formatNumber(count)}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            {rewards.length > rewardsShown ? (
              <button
                type="button"
                className="btn-ghost w-full"
                onClick={() => setRewardsShown(rewardsShown + REWARDS_SHOWN)}
              >
                Show more ({formatNumber(rewards.length - rewardsShown)})
              </button>
            ) : null}
          </div>
        ) : null}
        {result ? (
          <div className="space-y-2">
            <p role="status" className="text-center text-sm text-ink-secondary">
              {result.consumedCount} {RARITY_LABELS[resultTier]} traded for 1{' '}
              {result.reward.rarityLabel}
              {result.inheritedTag ? `, from the ${result.inheritedTag} collection` : null}
            </p>
            {result.reward.newToCollection ? (
              <p className="flex justify-center">
                <NewRibbon />
              </p>
            ) : null}
            <div
              key={result.reward.id}
              className="mx-auto max-w-[19rem] motion-safe:animate-reveal-card"
            >
              <WikiCard
                size="lg"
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
        {/* On a wide screen the reward has its own half: show what is at stake until it lands. */}
        {!result && !bulkResult && successor ? (
          <div
            aria-hidden
            data-testid="trade-up-prize"
            className={cn(
              'mx-auto hidden aspect-[5/7] w-full max-w-[19rem] flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-current bg-surface-sunken/60 lg:flex',
              RARITY_TEXT[successor as RarityTier],
            )}
          >
            <span className="text-8xl font-bold">?</span>
            <span className="text-lg font-semibold">
              1 {RARITY_LABELS[successor as RarityTier]}
            </span>
          </div>
        ) : null}
      </div>

      {confirming ? (
        <ConfirmDialog
          title={
            confirming === 'sweep'
              ? 'Trade up your non-favorites?'
              : confirming === 'spares'
                ? 'Trade up your duplicates?'
                : 'Trade up these cards?'
          }
          confirmLabel={`Trade up ${formatNumber(confirmIds.length)} cards`}
          danger
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            if (confirming === 'sweep') void bulkCraft(nonFavorites);
            else if (confirming === 'spares') void bulkCraft(duplicateExtras);
            else void craft();
          }}
        >
          <p>
            This trades {formatNumber(confirmIds.length)} {RARITY_LABELS[tier]} copies for{' '}
            {formatNumber(confirmIds.length / required)}{' '}
            {successor ? RARITY_LABELS[successor as RarityTier] : 'new'}{' '}
            {confirmIds.length / required === 1 ? 'card' : 'cards'}.
          </p>
          {cost.lost.length > 0 ? (
            <p className="mt-2">
              {cost.lost.length === 1
                ? '1 of these cards is your only copy, so it will leave your collection'
                : `${formatNumber(cost.lost.length)} of these cards are your only copy, so they will leave your collection`}
              .
            </p>
          ) : null}
          {confirming === 'one' && cost.lost.length > 0 ? (
            <ul className="mt-3 grid max-h-60 gap-2 overflow-y-auto sm:grid-cols-2">
              {cost.lost.map((card) => (
                <li
                  key={card.id}
                  className="flex min-w-0 items-center gap-2.5 rounded-lg bg-surface-sunken p-1.5 leading-tight"
                >
                  <UserAvatar
                    username={card.displayTitle}
                    avatarCard={{ ...card, cardId: card.id, focalX: 50, focalY: 50 }}
                    size={36}
                    roundedClass="rounded-md"
                  />
                  <span className="line-clamp-2 min-w-0 break-words text-ink-body">
                    {card.displayTitle}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {cost.wanted > 0 ? (
            <p className="mt-2">
              {cost.wanted === 1
                ? 'A friend wants 1 of these cards.'
                : `Friends want ${formatNumber(cost.wanted)} of these cards.`}
            </p>
          ) : null}
          {cost.shiny > 0 ? (
            <p className="mt-2">
              {cost.shiny === 1
                ? '1 copy is shiny.'
                : `${formatNumber(cost.shiny)} copies are shiny.`}
            </p>
          ) : null}
          <p className="mt-2">Favorite a card to keep it out of trade-ups.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
