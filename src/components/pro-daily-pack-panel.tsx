'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Crown, Loader2, PackageOpen } from 'lucide-react';
import {
  ApiError,
  claimProDailyPack,
  getProDailyPackStatus,
  errorMessage,
  withTurnstileStepUp,
} from '@/lib/api-client';
import { serverNow } from '@/lib/server-clock';
import { usePrices } from './price-provider';
import { PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import type { PackOpening } from '@/lib/packs';
import { BoosterReveal } from './booster-reveal';
import { PackOpeningStatus } from './pack-opening-status';
import { warmPackRipSounds } from '@/lib/audio';
import { usePlayer } from './player-provider';
import { useTurnstileChallenge } from './turnstile-widget';
import { useDelayedFlag } from '@/lib/use-delayed-flag';
import { beginPendingPackOpening, trackPackRequest } from '@/lib/pack-opening-resume';

const SLOW_OPEN_MS = 1800;

const creditLabel = (count: number) =>
  `${count} PRO ${count === 1 ? 'pack' : 'packs'} from your recharge ready to open`;

export function ProDailyPackPanel({
  onOpeningChange,
  onBusyChange,
  openRequest,
  variant = 'card',
}: {
  onOpeningChange?: (opening: boolean) => void;
  /** A pack is on its way: the page must keep this panel mounted to show it. */
  onBusyChange?: (busy: boolean) => void;
  openRequest?: number;
  /**
   * `stage` is the pack page, under the PRO cover that already names the
   * pack: no frame or blurb, only the action. `card` is the framed panel
   * used in Settings.
   */
  variant?: 'card' | 'stage';
}) {
  // Same rip-sound warmup as the pack page: the panel also lives in Settings.
  useEffect(() => warmPackRipSounds(), []);
  const userId = useSession().data?.user?.id;
  const { formatPrice } = usePrices();
  const { isPro, isLoading, proPackCredits = 0, refresh: refreshPlayer } = usePlayer();
  const { requestTurnstileToken } = useTurnstileChallenge();
  const inFlight = useRef(false);
  const handledOpenRequest = useRef(openRequest ?? 0);
  const [pending, setPending] = useState(false);
  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nextClaimAt, setNextClaimAt] = useState<string | null>(null);
  const [checkingClaim, setCheckingClaim] = useState(true);

  useEffect(() => {
    if (isLoading) return;
    if (!isPro) {
      setCheckingClaim(false);
      return;
    }
    let current = true;
    setCheckingClaim(true);
    void getProDailyPackStatus()
      .then((status) => {
        if (current) setNextClaimAt(status.nextClaimAt);
      })
      .catch(() => {
        // The claim route still enforces membership/cooldown on a failed read.
      })
      .finally(() => {
        if (current) setCheckingClaim(false);
      });
    return () => {
      current = false;
    };
  }, [isPro, isLoading]);

  useEffect(() => {
    if (!nextClaimAt) return;
    const remaining = new Date(nextClaimAt).getTime() - serverNow();
    if (!Number.isFinite(remaining)) return;
    const timer = setTimeout(() => setNextClaimAt(null), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [nextClaimAt]);

  const dailyDue = isPro && !(nextClaimAt && new Date(nextClaimAt).getTime() > serverNow());
  // A pack from a Booster Recharge opens with or without PRO, once the daily one is out of the way.
  const canOpen = !isLoading && !checkingClaim && (dailyDue || proPackCredits > 0);

  const claim = useCallback(async () => {
    if (!canOpen) return;
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await trackPackRequest(() =>
        withTurnstileStepUp(claimProDailyPack, requestTurnstileToken),
      );
      // Saved here too: the player may have left the page before the answer came.
      beginPendingPackOpening(userId, result.opening);
      setOpening(result.opening);
      setNextClaimAt(result.nextClaimAt);
      onOpeningChange?.(true);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not open the daily pack.'));
      if (cause instanceof ApiError && typeof cause.body?.nextClaimAt === 'string') {
        setNextClaimAt(cause.body.nextClaimAt);
      }
      // PRO ended while the page was open: the next tap shows what PRO gives.
      if (cause instanceof ApiError && cause.status === 403) void refreshPlayer();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, [canOpen, requestTurnstileToken, userId, onOpeningChange, refreshPlayer]);

  useEffect(() => {
    if (openRequest === undefined || openRequest === handledOpenRequest.current) return;
    if (isLoading || checkingClaim) return;
    handledOpenRequest.current = openRequest;
    void claim();
  }, [openRequest, isLoading, checkingClaim, claim]);

  useEffect(() => {
    onBusyChange?.(pending);
  }, [pending, onBusyChange]);

  const discoveringCard = useDelayedFlag(pending, SLOW_OPEN_MS);

  if (opening)
    return (
      <BoosterReveal
        opening={opening}
        onDone={() => {
          setOpening(null);
          onOpeningChange?.(false);
          // After the reveal: in Settings, the last pack read as spent takes this panel away.
          if (proPackCredits > 0) void refreshPlayer();
        }}
      />
    );

  if (variant === 'stage') {
    // Tapping the PRO cover opens the pack for members and shows the PRO
    // window to everyone else (see `PackShowcase`), so the stage only says
    // what is happening and when the next pack is due.
    return (
      <section
        aria-label="WikiDecks PRO"
        className="mx-auto flex w-full max-w-md flex-col items-center gap-1 text-center"
      >
        <PackOpeningStatus
          busy={pending}
          label={discoveringCard ? 'Discovering a new card on Wikipedia…' : 'Opening…'}
        />
        {proPackCredits > 0 && !dailyDue ? (
          <p className="text-sm font-semibold text-ink-secondary">{creditLabel(proPackCredits)}</p>
        ) : isPro && nextClaimAt ? (
          <p className="text-xs text-ink-muted">
            Next PRO pack:{' '}
            <time dateTime={nextClaimAt}>
              {new Date(nextClaimAt).toLocaleString('en-US', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </time>
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : null}
      </section>
    );
  }

  return (
    <section
      aria-label="WikiDecks PRO"
      className="rounded-2xl border border-violet-500/40 bg-gradient-to-br from-violet-600/20 via-surface to-surface p-5"
    >
      <h2 className="inline-flex items-center gap-2 text-base font-bold text-ink">
        <Crown className="h-5 w-5 text-amber-700 dark:text-amber-300" aria-hidden />
        {isPro ? 'Daily PRO Pack' : 'PRO Pack'}
      </h2>
      <p className="mt-2 text-sm text-ink-secondary">
        {isPro
          ? '15 cards with boosted rarity odds, once every 24 hours.'
          : '15 cards with boosted rarity odds.'}
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {nextClaimAt ? (
        <p className="mt-3 text-sm text-ink-muted">
          Next pack:{' '}
          <time dateTime={nextClaimAt}>
            {new Date(nextClaimAt).toLocaleString('en-US', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </time>
        </p>
      ) : null}
      {proPackCredits > 0 ? (
        <p className="mt-3 text-sm font-semibold text-ink-secondary">
          {creditLabel(proPackCredits)}
        </p>
      ) : null}
      {isLoading ? (
        <p className="mt-4 text-sm text-ink-muted">Checking membership…</p>
      ) : isPro || proPackCredits > 0 ? (
        <button
          type="button"
          onClick={() => void claim()}
          disabled={pending || !canOpen}
          className="btn-primary mt-4"
        >
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <PackageOpen className="h-4 w-4" aria-hidden />
          )}
          {pending
            ? discoveringCard
              ? 'Discovering a new card on Wikipedia…'
              : 'Opening…'
            : proPackCredits > 0 && !dailyDue
              ? 'Open PRO pack'
              : 'Open daily PRO pack'}
        </button>
      ) : (
        <Link href="/pro" className="btn-primary mt-4 inline-flex">
          Get PRO for {formatPrice(Math.round(PRO_PRICE_USD_MONTHLY * 100))}/month
        </Link>
      )}
    </section>
  );
}
