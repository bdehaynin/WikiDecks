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
import { Gift, Gavel, Layers, Sparkles, Swords, Timer, type LucideIcon } from 'lucide-react';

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
import { serverNow } from '@/lib/server-clock';
import type { PackOpening } from '@/lib/packs';
import { usePrices, usePurchaseLock } from './price-provider';
import { PRO_PRICE_USD_MONTHLY, TIER_LIMITS } from '@/lib/pro';
import { PACK_RECHARGE_PACKS, PACK_RECHARGE_PRICE_CENTS } from '@/lib/products';
import { formatCountdownShort } from '@/lib/format';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { useTurnstileChallenge } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';
import { PackOpeningStatus } from './pack-opening-status';
import { useDelayedFlag } from '@/lib/use-delayed-flag';
import { beginPendingPackOpening, trackPackRequest } from '@/lib/pack-opening-resume';

/** Past this wait, a card is almost certainly being freshly minted from a
 * live Wikipedia article rather than served from the local cache. */
const SLOW_OPEN_MS = 1800;

export function StandardBoostersPanel({
  onOpeningChange,
  onBusyChange,
  openRequest,
}: {
  onOpeningChange?: (opening: boolean) => void;
  /** A pack is on its way: the page must keep this panel mounted to show it. */
  onBusyChange?: (busy: boolean) => void;
  openRequest?: number;
}) {
  const { formatPrice, chargeFor } = usePrices();
  const purchaseLock = usePurchaseLock();
  const { refresh: refreshPlayer } = usePlayer();
  const { data: session, status } = useSession();
  const userId = session?.user?.id;
  const { notify } = useToast();
  const { requestTurnstileToken } = useTurnstileChallenge();

  const [stock, setStock] = useState<BoosterState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [isOpening, setIsOpening] = useState(false);
  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRecharging, setIsRecharging] = useState(false);
  const [now, setNow] = useState(serverNow);
  const lastLoadRef = useRef(0);
  const handledOpenRequest = useRef(openRequest ?? 0);

  const load = useCallback(async () => {
    lastLoadRef.current = Date.now();
    setLoadFailed(false);
    try {
      setStock(await getBoosters());
    } catch {
      // Offline or signed out: the paid panels below still work, and the
      // panel offers a retry instead of "Checking…" forever.
      setStock(null);
      setLoadFailed(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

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
    if (Date.now() - lastLoadRef.current < 3000) return;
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
      });
      await refreshPlayer();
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
    requestTurnstileToken,
    userId,
    setStock,
    refreshPlayer,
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

  /** Stripe recharge: 10 stockpiled packs now (see `lib/products.ts`). */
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
          <p>Couldn’t check your packs right now.</p>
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
      ) : isLoading || !stock ? (
        <p className="py-6 text-center text-sm text-ink-muted" aria-busy="true">
          Checking your packs…
        </p>
      ) : (
        <>
          <PackOpeningStatus
            busy={isOpening}
            label={discoveringCard ? 'Discovering a new card on Wikipedia…' : 'Opening…'}
          />
          <StockCounter boosters={stock.boosters} cap={stock.cap} nextRefillInMs={countdownMs()} />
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
                  : `Restock ${PACK_RECHARGE_PACKS} packs - ${formatPrice(PACK_RECHARGE_PRICE_CENTS)}`}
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

const PRO_PERKS: Array<{ Icon: LucideIcon; lead: string; rest: string }> = [
  {
    Icon: Timer,
    lead: 'Packs faster',
    rest: `a new pack every ${TIER_LIMITS.PRO.freePackCooldownMs / 60_000} minutes instead of ${TIER_LIMITS.FREE.freePackCooldownMs / 60_000}.`,
  },
  {
    Icon: Gift,
    lead: 'A PRO pack every day',
    rest: `${TIER_LIMITS.PRO.proDailyPackSize} cards with boosted rarity odds, free once a day.`,
  },
  {
    Icon: Swords,
    lead: 'More battles',
    rest: `send up to ${TIER_LIMITS.PRO.dailyDuels} battle challenges a day instead of ${TIER_LIMITS.FREE.dailyDuels}; accepting one never counts.`,
  },
  {
    Icon: Gavel,
    lead: 'More auctions',
    rest: `${TIER_LIMITS.PRO.maxActiveAuctions} active auctions instead of ${TIER_LIMITS.FREE.maxActiveAuctions}.`,
  },
];

/** PRO upsell for FREE players: what it unlocks, the exact USD price, one button. */
export function ProCard() {
  const { formatPrice, chargeFor } = usePrices();
  const purchaseLock = usePurchaseLock();
  const { notify } = useToast();
  const [pending, setPending] = useState(false);
  const cents = Math.round(PRO_PRICE_USD_MONTHLY * 100);
  const price = formatPrice(cents);

  async function subscribe() {
    if (pending) return;
    setPending(true);
    try {
      const session = await startCheckout('pro', undefined, undefined, chargeFor(cents));
      if (!session.url)
        throw new Error(
          'The payment page did not open. You have not been charged. Please try again.',
        );
      window.location.href = session.url;
    } catch (cause) {
      notify(errorMessage(cause, 'Checkout failed. Please try again.'));
      setPending(false);
    }
  }

  return (
    // Holographic "special printing" treatment in both themes, same idea as
    // a holo-rare card frame - but the base tone flips per theme (see the
    // sidebar Go Pro button for the same split): a dark card reads as
    // premium on the dark theme, while that same dark card looked like a
    // mismatched black box dropped onto the light theme, so light mode gets
    // a pearly amber/violet tint instead.
    <section
      aria-label="WikiDecks PRO"
      className="relative w-full overflow-hidden rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-100 via-rose-50 to-violet-100 p-5 shadow-[0_10px_26px_-16px_rgba(109,40,217,.35)] dark:border-amber-400/30 dark:from-[#1b1530] dark:via-[#241a3d] dark:to-[#120f22] dark:shadow-[0_18px_38px_-18px_rgba(0,0,0,.6)]"
    >
      {/* Foil sweep, the same recipe as the shiny card variant (see
          wiki-card.tsx's shiny-foil overlay) so PRO's "special" treatment
          matches the rest of the game instead of inventing a new one -
          tuned lighter for the light-mode tint so it still reads on white. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-2xl bg-[linear-gradient(115deg,transparent_30%,rgba(217,119,6,.18)_45%,rgba(124,58,237,.18)_50%,rgba(217,119,6,.18)_55%,transparent_70%)] bg-[length:200%_100%] motion-safe:animate-foil dark:bg-[linear-gradient(115deg,transparent_30%,rgba(252,211,77,.18)_45%,rgba(196,181,253,.22)_50%,rgba(252,211,77,.18)_55%,transparent_70%)]"
      />
      <div className="relative flex items-start gap-3">
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400/20 to-violet-500/20 ring-1 ring-inset ring-amber-400/40 dark:ring-amber-300/30"
        >
          <Sparkles className="h-5 w-5 text-amber-600 dark:text-amber-300" />
        </span>
        <div>
          <h2 className="text-lg font-bold text-[var(--ink)]">WikiDecks PRO</h2>
        </div>
      </div>
      <ul className="relative mt-4 space-y-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        {PRO_PERKS.map(({ Icon, lead, rest }) => (
          <li key={lead} className="flex items-start gap-3">
            <Icon
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300"
              aria-hidden
            />
            <span>
              <strong className="font-semibold text-[var(--ink)]">{lead}</strong>, {rest}
            </span>
          </li>
        ))}
        <li className="flex items-start gap-3">
          <Layers
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300"
            aria-hidden
          />
          <span>
            <strong className="font-semibold text-[var(--ink)]">{price} per month</strong>, billed
            by Stripe, cancel anytime in Settings.
          </span>
        </li>
      </ul>
      <button
        type="button"
        onClick={() => void subscribe()}
        disabled={purchaseLock !== null || pending}
        className="relative mt-5 block w-full rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 px-4 py-3.5 text-center text-base font-bold text-white transition-transform hover:scale-[1.01] disabled:opacity-60"
      >
        {purchaseLock ? purchaseLock.label : pending ? 'Opening checkout…' : 'Subscribe to PRO'}
      </button>
    </section>
  );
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
