'use client';

/**
 * components/monthly-packs-panel.tsx
 * ---------------------------------------------------------------------------
 * The stage panel for one monthly edition, selected in the pack carousel.
 * The carousel owns the purchase confirmation; this panel opens the pack
 * (`POST /api/packs/monthly`) and plays the shared reveal.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Loader2, LogIn, PackageOpen } from 'lucide-react';

import {
  ApiError,
  errorMessage,
  openMonthlyPack,
  toDisplayCard,
  withTurnstileStepUp,
} from '@/lib/api-client';
import { formatNumber, formatWikicoins } from '@/lib/format';
import { OFFICIAL_DROP_WEIGHTS, type PackOpening } from '@/lib/packs';
import {
  MONTHLY_PACK_CARD_COUNT,
  MONTHLY_PACK_COST,
  type MonthlyEdition,
} from '@/lib/packs/monthly';
import type { PackCardFeed } from '@/lib/pack-card-feed';
import { beginPendingPackOpening } from '@/lib/pack-opening-resume';
import { completedOpening, startProgressiveOpening } from '@/lib/progressive-pack-opening';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { useTurnstileChallenge } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';

export function MonthlyPackPanel({
  edition,
  onOpeningChange,
  openRequest,
  onRequestOpen,
}: {
  edition: MonthlyEdition;
  onOpeningChange?: (opening: boolean) => void;
  openRequest?: number;
  onRequestOpen?: () => void;
}) {
  const { data: session, status } = useSession();
  const { coins, setCoins } = usePlayer();
  const { notify } = useToast();
  const { requestTurnstileToken } = useTurnstileChallenge();
  const [opening, setOpening] = useState<{ opening: PackOpening; feed: PackCardFeed } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handledOpenRequest = useRef(openRequest ?? 0);
  const userId = session?.user?.id;
  const canAfford = coins !== null && coins >= MONTHLY_PACK_COST;

  const buy = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    // The pack animation starts now and overlaps the request. A monthly pack's rarities are
    // only known once its cards are built, so they all land together when the server answers.
    const { opening: provisional, controller } = startProgressiveOpening({
      id: `monthly:${edition.month}`,
      name: `${edition.name} Booster`,
      description: `Five cards created in ${edition.name}.`,
      cardCount: MONTHLY_PACK_CARD_COUNT,
      cost: MONTHLY_PACK_COST,
      weights: OFFICIAL_DROP_WEIGHTS,
      accent: 'from-amber-400/25 to-orange-700/10 border-amber-400/40',
    });
    setOpening({ opening: provisional, feed: controller.feed });
    onOpeningChange?.(true);
    try {
      const result = await withTurnstileStepUp(
        (token) => openMonthlyPack(edition.month, token),
        requestTurnstileToken,
      );
      setCoins(result.coinsRemaining);
      controller.setLineup({
        rarities: result.slots.map((slot) => slot.rarity),
        variants: result.slots.map((slot) => slot.variant),
      });
      for (const slot of result.slots)
        controller.setCard(slot.slot, toDisplayCard(slot.card), slot.rarity, slot.variant);
      beginPendingPackOpening(
        userId,
        completedOpening(
          provisional,
          result.slots.map((slot) => ({ ...slot, card: toDisplayCard(slot.card) })),
        ),
      );
    } catch (cause) {
      // Nothing was charged: close the reveal that had already started.
      setOpening(null);
      onOpeningChange?.(false);
      const message =
        cause instanceof ApiError && cause.status === 402
          ? `You need ${formatWikicoins(MONTHLY_PACK_COST)} to open this edition.`
          : errorMessage(cause, 'Could not open this monthly edition.');
      setError(message);
      notify(message);
    } finally {
      setBusy(false);
    }
  }, [busy, edition, onOpeningChange, requestTurnstileToken, setCoins, userId, notify]);

  useEffect(() => {
    if (openRequest === undefined || openRequest === handledOpenRequest.current) return;
    if (status === 'loading') return;
    handledOpenRequest.current = openRequest;
    if (session?.user) void buy();
  }, [openRequest, status, session?.user, buy]);

  if (opening)
    return (
      <BoosterReveal
        opening={opening.opening}
        feed={opening.feed}
        onDone={() => {
          setOpening(null);
          onOpeningChange?.(false);
        }}
      />
    );

  if (status === 'loading') {
    return (
      <div className="panel flex h-24 items-center justify-center gap-2" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="text-sm text-slate-500">Checking your session…</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-center gap-3 p-4">
        <p className="min-w-[12rem] flex-1 text-xs text-slate-500">
          {formatNumber(MONTHLY_PACK_CARD_COUNT)} cards from articles first created in{' '}
          <span className="text-ink-secondary">{edition.name}</span>. The latest three monthly
          editions stay on sale.
        </p>
        {!session?.user ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <LogIn className="h-3.5 w-3.5" aria-hidden />
            Sign in to open packs
          </span>
        ) : (
          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              onClick={() => (onRequestOpen ? onRequestOpen() : void buy())}
              disabled={busy || !canAfford}
              className="btn-primary"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <PackageOpen className="h-4 w-4" aria-hidden />
              )}
              {busy ? 'Opening…' : `Open ${edition.name} (${formatNumber(MONTHLY_PACK_COST)})`}
            </button>
            {!canAfford && !busy ? (
              <span className="text-xs text-amber-700 dark:text-amber-300">
                Not enough WikiCoins
              </span>
            ) : null}
          </div>
        )}
      </div>
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
