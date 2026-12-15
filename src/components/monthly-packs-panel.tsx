'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { Loader2, PackageOpen } from 'lucide-react';

import {
  ApiError,
  errorMessage,
  getMonthlyEditionsView,
  openMonthlyPack,
  toDisplayCard,
  withTurnstileStepUp,
} from '@/lib/api-client';
import { formatWikicoins } from '@/lib/format';
import { OFFICIAL_DROP_WEIGHTS, type PackOpening } from '@/lib/packs';
import type { PackCardFeed } from '@/lib/pack-card-feed';
import { beginPendingPackOpening } from '@/lib/pack-opening-resume';
import { completedOpening, startProgressiveOpening } from '@/lib/progressive-pack-opening';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { useTurnstileChallenge } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';
import { WikicoinIcon } from './wikicoin-icon';

export function MonthlyPacksPanel({
  onOpeningChange,
}: {
  onOpeningChange?: (opening: boolean) => void;
}) {
  const { data: session, status } = useSession();
  const { coins, setCoins } = usePlayer();
  const { notify } = useToast();
  const { requestTurnstileToken } = useTurnstileChallenge();
  const [editions, setEditions] = useState<Awaited<
    ReturnType<typeof getMonthlyEditionsView>
  > | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [opening, setOpening] = useState<{ opening: PackOpening; feed: PackCardFeed } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getMonthlyEditionsView()
      .then((result) => {
        if (active) setEditions(result);
      })
      .catch((cause) => {
        if (active) setError(errorMessage(cause, 'Monthly editions are unavailable right now.'));
      });
    return () => {
      active = false;
    };
  }, []);

  async function buy(month: string) {
    if (busy) return;
    setSelected(month);
    setBusy(true);
    setError(null);
    // The pack animation starts now and overlaps the request. A monthly pack's rarities are
    // only known once its cards are built, so they all land together when the server answers.
    const edition = editions?.editions.find((entry) => entry.month === month);
    const { opening: provisional, controller } = startProgressiveOpening({
      id: `monthly:${month}`,
      name: `${edition?.name ?? month} Booster`,
      description: `Five cards created in ${month}.`,
      cardCount: editions?.cardCount ?? 5,
      cost: editions?.cost ?? 100,
      weights: OFFICIAL_DROP_WEIGHTS,
      accent: 'from-amber-400/25 to-orange-700/10 border-amber-400/40',
    });
    setOpening({ opening: provisional, feed: controller.feed });
    onOpeningChange?.(true);
    try {
      const result = await withTurnstileStepUp(
        (token) => openMonthlyPack(month, token),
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
        session?.user?.id,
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
          ? `You need ${formatWikicoins(editions?.cost ?? 100)} to open this edition.`
          : errorMessage(cause, 'Could not open this monthly edition.');
      setError(message);
      notify(message);
    } finally {
      setBusy(false);
      setSelected(null);
    }
  }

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

  return (
    <section aria-labelledby="monthly-packs-heading" className="mt-8 space-y-4">
      <div>
        <h2 id="monthly-packs-heading" className="text-lg font-bold text-ink">
          Monthly editions
        </h2>
        <p className="mt-1 text-sm text-ink-secondary">
          Five cards from articles first created during each edition month. The latest three
          editions remain available.
        </p>
      </div>
      {editions ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {editions.editions.map((edition) => (
            <article key={edition.month} className="panel flex flex-col gap-3 p-4">
              <div>
                <p className="font-semibold text-ink">{edition.name} Booster</p>
                <p className="mt-1 text-xs text-ink-muted">Articles created in {edition.name}</p>
              </div>
              <div className="flex items-center justify-between text-xs text-ink-secondary">
                <span>{editions.cardCount} cards</span>
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-300">
                  <WikicoinIcon className="h-3.5 w-3.5" /> {formatWikicoins(editions.cost)}
                </span>
              </div>
              {session?.user ? (
                <button
                  type="button"
                  onClick={() => setConfirming(edition.month)}
                  disabled={busy || coins === null || coins < editions.cost}
                  className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy && selected === edition.month ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <PackageOpen className="h-4 w-4" />
                  )}
                  Open edition
                </button>
              ) : status === 'loading' ? (
                <button type="button" disabled className="btn-ghost w-full opacity-60">
                  Checking account…
                </button>
              ) : (
                <Link href="/login?callbackUrl=/pack" className="btn-primary w-full justify-center">
                  Sign in to open
                </Link>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="text-sm text-ink-muted" aria-live="polite">
          Loading monthly editions…
        </p>
      )}
      {error ? (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      ) : null}
      {confirming ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="monthly-pack-confirm-title"
            className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-surface-raised p-6 shadow-2xl"
          >
            <h2 id="monthly-pack-confirm-title" className="text-lg font-bold text-ink">
              Open {editions?.editions.find((edition) => edition.month === confirming)?.name}{' '}
              Booster?
            </h2>
            <p className="mt-2 text-sm text-ink-secondary">
              You’ll receive five cards first created during this month’s edition.
            </p>
            <p className="mt-2 text-xs text-ink-muted">
              Cost: {formatWikicoins(editions?.cost ?? 100)} · Balance:{' '}
              {coins === null ? 'checking…' : formatWikicoins(coins)}
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setConfirming(null)} className="btn-ghost">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const month = confirming;
                  setConfirming(null);
                  void buy(month);
                }}
                disabled={busy || coins === null || coins < (editions?.cost ?? 100)}
                className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                Confirm purchase
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
