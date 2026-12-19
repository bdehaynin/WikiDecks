'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Crown, Loader2, PackageOpen } from 'lucide-react';
import {
  ApiError,
  claimProDailyPack,
  getProDailyPackStatus,
  errorMessage,
  withTurnstileStepUp,
} from '@/lib/api-client';
import { usePrices } from './price-provider';
import { PRO_PRICE_USD_MONTHLY } from '@/lib/pro';
import type { PackOpening } from '@/lib/packs';
import { BoosterReveal } from './booster-reveal';
import { PACK_OPEN_ACTION_CLASS, PackOpenButton } from './pack-open-button';
import { warmPackRipSounds } from '@/lib/audio';
import { usePlayer } from './player-provider';
import { useTurnstileChallenge } from './turnstile-widget';
import { useDelayedFlag } from '@/lib/use-delayed-flag';

const SLOW_OPEN_MS = 1800;

export function ProDailyPackPanel({
  onOpeningChange,
  openRequest,
  variant = 'card',
}: {
  onOpeningChange?: (opening: boolean) => void;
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
  const { formatPrice } = usePrices();
  const { isPro, isLoading } = usePlayer();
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
    const remaining = new Date(nextClaimAt).getTime() - Date.now();
    if (!Number.isFinite(remaining)) return;
    const timer = setTimeout(() => setNextClaimAt(null), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [nextClaimAt]);

  const claim = useCallback(async () => {
    if (
      isLoading ||
      !isPro ||
      checkingClaim ||
      Boolean(nextClaimAt && new Date(nextClaimAt).getTime() > Date.now())
    )
      return;
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await withTurnstileStepUp(claimProDailyPack, requestTurnstileToken);
      setOpening(result.opening);
      setNextClaimAt(result.nextClaimAt);
      onOpeningChange?.(true);
    } catch (cause) {
      setError(errorMessage(cause, 'Could not open the daily pack.'));
      if (cause instanceof ApiError && typeof cause.body?.nextClaimAt === 'string') {
        setNextClaimAt(cause.body.nextClaimAt);
      }
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }, [isLoading, isPro, checkingClaim, nextClaimAt, requestTurnstileToken, onOpeningChange]);

  useEffect(() => {
    if (openRequest === undefined || openRequest === handledOpenRequest.current) return;
    if (isLoading || checkingClaim) return;
    handledOpenRequest.current = openRequest;
    void claim();
  }, [openRequest, isLoading, checkingClaim, claim]);

  const discoveringCard = useDelayedFlag(pending, SLOW_OPEN_MS);

  if (opening)
    return (
      <BoosterReveal
        opening={opening}
        onDone={() => {
          setOpening(null);
          onOpeningChange?.(false);
        }}
      />
    );

  if (variant === 'stage') {
    return (
      <section
        aria-label="WikiDecks PRO"
        className="mx-auto flex w-full max-w-md flex-col items-center gap-1 text-center"
      >
        {isLoading ? (
          <p className="flex min-h-[2.5rem] items-center text-sm text-ink-muted">
            Checking membership…
          </p>
        ) : isPro ? (
          <PackOpenButton
            onClick={() => void claim()}
            disabled={
              pending ||
              checkingClaim ||
              Boolean(nextClaimAt && new Date(nextClaimAt).getTime() > Date.now())
            }
            busy={pending}
            busyLabel={discoveringCard ? 'Discovering a new card on Wikipedia…' : 'Opening…'}
            aria-label={pending ? undefined : 'Open daily PRO pack'}
          />
        ) : (
          <Link href="/pro" className={PACK_OPEN_ACTION_CLASS}>
            Get PRO — {formatPrice(Math.round(PRO_PRICE_USD_MONTHLY * 100))}/month
          </Link>
        )}
        {nextClaimAt ? (
          <p className="text-xs text-ink-muted">
            Next pack: <time dateTime={nextClaimAt}>{new Date(nextClaimAt).toLocaleString()}</time>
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
        Daily PRO Pack
      </h2>
      <p className="mt-2 text-sm text-ink-secondary">
        15 cards with boosted rarity odds, once every 24 hours.
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </p>
      ) : null}
      {nextClaimAt ? (
        <p className="mt-3 text-sm text-ink-muted">
          Next pack: <time dateTime={nextClaimAt}>{new Date(nextClaimAt).toLocaleString()}</time>
        </p>
      ) : null}
      {isLoading ? (
        <p className="mt-4 text-sm text-ink-muted">Checking membership…</p>
      ) : isPro ? (
        <button
          type="button"
          onClick={() => void claim()}
          disabled={
            pending ||
            checkingClaim ||
            Boolean(nextClaimAt && new Date(nextClaimAt).getTime() > Date.now())
          }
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
            : 'Open daily PRO pack'}
        </button>
      ) : (
        <Link href="/pro" className="btn-primary mt-4 inline-flex">
          Get PRO — {formatPrice(Math.round(PRO_PRICE_USD_MONTHLY * 100))}/month
        </Link>
      )}
    </section>
  );
}
