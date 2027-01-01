'use client';

/**
 * components/standard-boosters-panel.tsx
 * ---------------------------------------------------------------------------
 * The standard-booster stockpile: live count, refill countdown, and opening.
 *
 * One booster accrues per period up to 10 (10 min standard, 3 min PRO - see
 * `lib/boosters.ts` and `TIER_LIMITS`); each
 * opening spends one and mints 5 cards on the configured rarity rates with a
 * guaranteed Uncommon-or-better floor. Openings carry a single-use Turnstile
 * token like paid purchases - standard packs are the most farmable surface.
 *
 * The countdown ticks every second from the server-provided refill stamp.
 * When it crosses zero below the cap, the stockpile is re-read (the server
 * is the authority on accrual - the client never increments the count
 * itself), which resets the cooldown for the next pack.
 *
 * Call to action (modelled on the Wiki Masters pull screen): an Open
 * action, the stock counter, a full-width restock button and, for FREE players, a PRO card listing what the subscription unlocks (both only
 * at 0 packs). The pack art
 * itself is the carousel above. Open stays on screen at 0/10 (disabled) so
 * the page never jumps.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';

import {
  ApiError,
  answerLost,
  errorMessage,
  getBoosters,
  openStandardBooster,
  startCheckout,
  withTurnstileStepUp,
  type BoosterState,
} from '@/lib/api-client';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { serverNow } from '@/lib/server-clock';
import type { PackOpening } from '@/lib/packs';
import { usePrices, usePurchaseLock } from './price-provider';
import { TIER_LIMITS } from '@/lib/pro';
import {
  PACK_RECHARGE_PACKS,
  PACK_RECHARGE_PRICE_CENTS,
  PACK_RECHARGE_PRO_PACKS,
} from '@/lib/products';
import { formatCountdownShort } from '@/lib/format';
import { cn } from '@/lib/cn';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { ProCard } from './pro-card';
import { useTurnstileChallenge } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';
import { PackOpeningStatus } from './pack-opening-status';
import { PACK_ACTIONS_MIN_HEIGHT } from './pack-stage-size';
import { useDelayedFlag } from '@/lib/use-delayed-flag';
import { beginPendingPackOpening, trackPackRequest } from '@/lib/pack-opening-resume';

/** How often a passed refill is asked about: answers can lag the clock, and a phone can be offline. */
const REFILL_LOOK_MS = 3_000;
const REFILL_RETRY_MS = 15_000;

/** Past this wait, a card is almost certainly being freshly minted from a
 * live Wikipedia article rather than served from the local cache. */
const SLOW_OPEN_MS = 1800;

export function StandardBoostersPanel({
  onOpeningChange,
  onBusyChange,
  onPacksToUnlock,
  openRequest,
}: {
  onOpeningChange?: (opening: boolean) => void;
  /** A pack is on its way: the page must keep this panel mounted to show it. */
  onBusyChange?: (busy: boolean) => void;
  /** Packs left before the other packs appear, or null when it could not be read. */
  onPacksToUnlock?: (left: number | null) => void;
  openRequest?: number;
}) {
  const { formatPrice, chargeFor } = usePrices();
  const purchaseLock = usePurchaseLock();
  const { refresh: refreshPlayer } = usePlayer();
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const { notify } = useToast();
  const { requestTurnstileToken } = useTurnstileChallenge();

  // The count of the last visit shows while it is read again; opening waits for the new one.
  const [stock, setStock] = useState(() => lastAnswer<BoosterState>('boosters', userId));
  useEffect(() => {
    if (stock) keepAnswer('boosters', userId, stock);
  }, [stock, userId]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRecharging, setIsRecharging] = useState(false);
  const [now, setNow] = useState(serverNow);
  const nextLookRef = useRef(0);
  /** The count on screen was read during this visit, not kept from the last one. */
  const readNow = useRef(false);
  const handledOpenRequest = useRef(openRequest ?? 0);

  const load = useCallback(async () => {
    nextLookRef.current = Date.now() + REFILL_LOOK_MS;
    setLoadFailed(false);
    try {
      const next = await getBoosters();
      readNow.current = true;
      setStock(next);
      onPacksToUnlock?.(next.packsToUnlock ?? null);
    } catch (cause) {
      // A refill read that fails, as on a phone just unlocked, takes nothing away from a player
      // who has packs to open: the count stays, and the read is tried again.
      if (readNow.current && !(cause instanceof ApiError && cause.status === 401)) {
        nextLookRef.current = Date.now() + REFILL_RETRY_MS;
        return;
      }
      readNow.current = false;
      // Offline or signed out: the paid panels below still work, and the
      // panel offers a retry instead of "Checking…" forever.
      setStock(null);
      setLoadFailed(true);
      onPacksToUnlock?.(null);
    } finally {
      setIsLoading(false);
    }
  }, [onPacksToUnlock]);

  useEffect(() => {
    void load();
  }, [load]);

  // The connection is back: read the packs without waiting for a tap.
  useEffect(() => {
    if (!loadFailed) return;
    const again = () => void load();
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [loadFailed, load]);

  // Tick every second so the countdown visibly runs down in real time.
  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Crossing a refill boundary re-reads the stockpile (throttled): the
  // server accrues the pack and stamps the next refill, which resets this
  // countdown for the following pack. At the cap there is no boundary to
  // cross, so nothing polls.
  useEffect(() => {
    if (!stock || stock.boosters >= stock.cap) return;
    if (new Date(stock.nextRefillAt).getTime() > now) return;
    if (Date.now() < nextLookRef.current) return;
    void load();
  }, [now, stock, load]);

  useEffect(() => {
    onBusyChange?.(isOpening);
  }, [isOpening, onBusyChange]);

  const discoveringCard = useDelayedFlag(isOpening, SLOW_OPEN_MS);
  const canOpen = (stock?.boosters ?? 0) > 0 && !isOpening;
  // PRO members refill every 3 minutes, so the upgrade card is only for
  // FREE players (unknown/absent tier reads as FREE, never hide the upsell).
  const isPro = stock?.refillMinutes === TIER_LIMITS.PRO.freePackCooldownMs / 60_000;

  const open = useCallback(async () => {
    if (!canOpen) return;
    setIsOpening(true);
    setError(null);
    try {
      const result = await trackPackRequest(() =>
        withTurnstileStepUp(openStandardBooster, requestTurnstileToken),
      );
      // Saved here too: the player may have left the page before the answer came.
      beginPendingPackOpening(userId, result.opening);
      setOpening(result.opening);
      onOpeningChange?.(true);
      setStock({
        boosters: result.boosters,
        cap: stock?.cap ?? 10,
        // Keep the tier's refill rate: dropping it made PRO members see the
        // FREE upgrade card after every opening.
        refillMinutes: stock?.refillMinutes,
        nextRefillAt: result.nextRefillAt,
        packsToUnlock: result.packsToUnlock,
      });
      onPacksToUnlock?.(result.packsToUnlock ?? null);
    } catch (cause) {
      const message = errorMessage(cause, 'Could not open the pack.');
      setError(message);
      notify(message);
      // Opened in another tab, or no answer: show the packs left as they are now.
      if (answerLost(cause) || (cause instanceof ApiError && cause.status === 429)) void load();
    } finally {
      setIsOpening(false);
    }
  }, [
    canOpen,
    onOpeningChange,
    onPacksToUnlock,
    requestTurnstileToken,
    userId,
    setStock,
    notify,
    load,
    stock?.cap,
    stock?.refillMinutes,
  ]);

  useEffect(() => {
    if (openRequest === undefined || openRequest === handledOpenRequest.current) return;
    if (isLoading) return;
    handledOpenRequest.current = openRequest;
    void open();
  }, [openRequest, isLoading, open]);

  /** Stripe recharge: 10 stockpiled packs and a PRO pack now (see `lib/products.ts`). */
  async function recharge() {
    if (isRecharging) return;
    setIsRecharging(true);
    setError(null);
    try {
      const session = await startCheckout(
        'packs',
        undefined,
        undefined,
        chargeFor(PACK_RECHARGE_PRICE_CENTS),
      );
      if (!session.url)
        throw new Error(
          'The payment page did not open. You have not been charged. Please try again.',
        );
      window.location.href = session.url;
    } catch (cause) {
      const message = errorMessage(cause, 'Checkout failed. Please try again.');
      setError(message);
      notify(message);
    } finally {
      setIsRecharging(false);
    }
  }

  if (opening) {
    return (
      <BoosterReveal
        opening={opening}
        onDone={() => {
          setOpening(null);
          onOpeningChange?.(false);
          void refreshPlayer();
        }}
      />
    );
  }

  return (
    <section
      aria-label="Standard booster"
      className="mx-auto flex w-full max-w-md flex-col items-center gap-2"
    >
      {!stock && loadFailed && status === 'unauthenticated' ? (
        // Signed out from another device: trying again can never work here.
        <div className="flex flex-col items-center gap-3 py-6 text-center text-sm text-ink-muted">
          <p>You are signed out.</p>
          <Link href="/login?callbackUrl=/pack" className="btn-primary">
            Sign in
          </Link>
        </div>
      ) : !isLoading && !stock && loadFailed ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-ink-muted">
          <p>Couldn’t check your packs right now. They are safe.</p>
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              void load();
            }}
            className="font-semibold text-ink-accent hover:underline"
          >
            Try again
          </button>
        </div>
      ) : !stock ? (
        <p className="py-[1.375rem] text-center text-sm text-ink-muted" aria-busy="true">
          Checking your packs…
        </p>
      ) : (
        <>
          {/* "Opening…" takes the counter's place: added above it, it made the page grow. */}
          <div className={cn('flex flex-col items-center', PACK_ACTIONS_MIN_HEIGHT)}>
            {isOpening ? (
              <PackOpeningStatus
                busy
                label={discoveringCard ? 'Discovering a new card on Wikipedia…' : 'Opening…'}
              />
            ) : (
              <StockCounter
                boosters={stock.boosters}
                cap={stock.cap}
                nextRefillInMs={countdownMs()}
              />
            )}
          </div>
          {stock.boosters <= 0 ? (
            <button
              type="button"
              onClick={() => void recharge()}
              disabled={purchaseLock !== null || isRecharging}
              className="w-full rounded-xl bg-emerald-500 px-4 py-3.5 text-base font-bold text-white transition-transform hover:scale-[1.01] disabled:opacity-50"
            >
              {purchaseLock
                ? purchaseLock.code === 'PURCHASES_PAUSED'
                  ? `Pack restocks: ${purchaseLock.label.toLowerCase()}`
                  : purchaseLock.label
                : isRecharging
                  ? 'Redirecting…'
                  : `Restock ${PACK_RECHARGE_PACKS} packs + ${PACK_RECHARGE_PRO_PACKS} PRO pack - ${formatPrice(PACK_RECHARGE_PRICE_CENTS)}`}
            </button>
          ) : null}
          {stock.boosters <= 0 && !isPro ? <ProCard /> : null}
        </>
      )}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}
    </section>
  );

  function countdownMs(): number {
    if (!stock) return 0;
    return new Date(stock.nextRefillAt).getTime() - now;
  }
}

/**
 * Compact stock badge: count, label and the live refill countdown (or the
 * full-stock note at the cap). The only numbers on the stage.
 */
function StockCounter({
  boosters,
  cap,
  nextRefillInMs,
}: {
  boosters: number;
  cap: number;
  nextRefillInMs: number;
}) {
  const full = boosters >= cap;
  return (
    <div className="mx-auto flex w-fit flex-col items-center gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--well)] px-3 py-1.5 text-center [box-shadow:var(--shadow-well)]">
      <p className="font-mono text-sm font-bold tabular-nums leading-tight">
        <span className="text-ink-accent">{boosters}</span>
        <span className="text-ink-muted"> / {cap}</span>
      </p>
      <p className="text-[10px] leading-tight text-ink-muted">packs available</p>
      {!full ? (
        <p className="text-[10px] leading-tight text-ink-secondary">
          Next in{' '}
          <span className="font-mono tabular-nums text-ink-accent">
            {formatCountdownShort(nextRefillInMs)}
          </span>
        </p>
      ) : null}
    </div>
  );
}
