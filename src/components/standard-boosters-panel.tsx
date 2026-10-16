'use client';

/**
 * components/standard-boosters-panel.tsx
 * ---------------------------------------------------------------------------
 * The standard-booster stockpile: live count, refill countdown, and opening.
 *
 * One booster accrues per period up to 10 (10 min standard, 3 min PRO - see
 * `lib/boosters.ts` and `TIER_LIMITS`); each
 * opening spends one and mints 5 cards on the official drop rates with a
 * guaranteed Rare-or-better floor. Openings carry a single-use Turnstile
 * token like paid purchases - standard packs are the most farmable surface.
 *
 * The countdown ticks every second from the server-provided refill stamp.
 * When it crosses zero below the cap, the stockpile is re-read (the server
 * is the authority on accrual - the client never increments the count
 * itself), which resets the cooldown for the next pack.
 *
 * At 0/10 the open action gives way to a prominent PRO upgrade card (FREE
 * players only - PRO members already refill every 3 minutes) with the
 * one-time Stripe restock as the secondary action.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { useSession } from 'next-auth/react';

import {
  errorMessage,
  getBoosters,
  openStandardBooster,
  startCheckout,
  type BoosterState,
} from '@/lib/api-client';
import type { PackOpening } from '@/lib/packs';
import { PRO_PRICE_USD_MONTHLY, TIER_LIMITS } from '@/lib/pro';
import { PACK_RECHARGE_PACKS, PACK_RECHARGE_PRICE_CENTS, formatCents } from '@/lib/products';
import { formatCountdownShort, formatNumber } from '@/lib/format';
import { beginPendingPackOpening, readPendingPackOpening } from '@/lib/pack-opening-resume';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { isTurnstileConfigured, TurnstileWidget } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';

export function StandardBoostersPanel() {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const { refresh: refreshPlayer } = usePlayer();
  const { notify } = useToast();

  const [stock, setStock] = useState<BoosterState | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isOpening, setIsOpening] = useState(false);
  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileSignal, setTurnstileSignal] = useState(0);
  const [isRecharging, setIsRecharging] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const lastLoadRef = useRef(0);

  useEffect(() => {
    if (!userId) return;
    const pending = readPendingPackOpening(userId);
    if (pending?.opening.pack.id === 'free-booster') {
      setOpening(pending.opening);
    }
  }, [userId]);

  const load = useCallback(async () => {
    lastLoadRef.current = Date.now();
    try {
      setStock(await getBoosters());
    } catch {
      // Offline or signed out: the paid panels below still work.
      setStock(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Tick every second so the countdown visibly runs down in real time.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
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

  const botCheckPassed = !isTurnstileConfigured || turnstileToken !== null;
  const canOpen = (stock?.boosters ?? 0) > 0 && !isOpening && !opening && botCheckPassed;
  const exhausted = !isLoading && stock !== null && stock.boosters <= 0;
  // PRO members refill every 3 minutes, so the upgrade card is only for
  // FREE players (unknown/absent tier reads as FREE, never hide the upsell).
  const isPro = stock?.refillMinutes === TIER_LIMITS.PRO.freePackCooldownMs / 60_000;

  async function open() {
    if (!canOpen || opening) return;
    setIsOpening(true);
    setError(null);
    try {
      const result = await openStandardBooster(turnstileToken);
      beginPendingPackOpening(userId, result.opening);
      setOpening(result.opening);
      setStock({
        boosters: result.boosters,
        cap: stock?.cap ?? 10,
        nextRefillAt: result.nextRefillAt,
      });
      await refreshPlayer();
      notify(`Standard booster opened: ${formatNumber(result.granted)} new cards.`, 'success');
    } catch (cause) {
      const message = errorMessage(cause, 'Could not open the booster.');
      setError(message);
      notify(message);
    } finally {
      setIsOpening(false);
      setTurnstileSignal((signal) => signal + 1);
    }
  }

  /** Stripe recharge: 10 stockpiled packs now (see `lib/products.ts`). */
  async function recharge() {
    if (isRecharging) return;
    setIsRecharging(true);
    setError(null);
    try {
      const session = await startCheckout('packs');
      if (!session.url) throw new Error('Checkout started but returned no URL.');
      window.location.href = session.url;
    } catch (cause) {
      const message = errorMessage(cause, 'Checkout failed. Please try again.');
      setError(message);
      notify(message);
    } finally {
      setIsRecharging(false);
    }
  }

  return (
    <section
      aria-label="Standard booster"
      className="mx-auto flex w-full max-w-xs flex-col items-center gap-4"
    >
      {isLoading || !stock ? (
        <p className="py-6 text-center text-sm text-slate-500" aria-busy="true">
          Checking your stockpile…
        </p>
      ) : exhausted ? (
        <>
          {isPro ? null : (
            <div className="w-full rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-center">
              <p className="text-sm font-bold text-amber-300">Out of boosters</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                Go PRO and refill a pack every 3 minutes, claim a daily 15 card PRO pack, and unlock
                more duels and auctions.
              </p>
              <Link
                href="/pro"
                className="mt-3 inline-block w-full rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-amber-950 transition-transform hover:scale-[1.01]"
              >
                Upgrade to PRO (${PRO_PRICE_USD_MONTHLY.toFixed(2)}/month)
              </Link>
            </div>
          )}
          <button
            type="button"
            onClick={() => void recharge()}
            disabled={isRecharging}
            className={
              isPro
                ? 'w-full rounded-xl bg-emerald-400 px-4 py-3 text-sm font-bold text-emerald-950 transition-transform hover:scale-[1.01] disabled:opacity-50'
                : 'w-full rounded-xl px-4 py-2 text-xs font-semibold text-slate-300 ring-1 ring-white/15 transition-colors hover:bg-white/5 disabled:opacity-50'
            }
          >
            {isRecharging
              ? 'Redirecting…'
              : isPro
                ? `Restock ${PACK_RECHARGE_PACKS} packs - ${formatCents(PACK_RECHARGE_PRICE_CENTS)}`
                : `Or restock ${PACK_RECHARGE_PACKS} packs now for ${formatCents(PACK_RECHARGE_PRICE_CENTS)}`}
          </button>
          <StockCounter boosters={stock.boosters} cap={stock.cap} nextRefillInMs={countdownMs()} />
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => void open()}
            disabled={!canOpen}
            title={!botCheckPassed ? 'Complete the challenge first' : undefined}
            className="min-h-[2.5rem] text-lg font-bold text-emerald-400 transition-colors hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isOpening ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                Opening…
              </span>
            ) : (
              'Open'
            )}
          </button>
          {isTurnstileConfigured ? (
            <TurnstileWidget onVerify={setTurnstileToken} resetSignal={turnstileSignal} />
          ) : null}
          <StockCounter boosters={stock.boosters} cap={stock.cap} nextRefillInMs={countdownMs()} />
        </>
      )}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {opening ? (
        <BoosterReveal
          opening={opening}
          userId={userId}
          onDone={() => {
            setOpening(null);
            void refreshPlayer();
          }}
        />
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
    <div className="mx-auto flex w-fit min-w-[200px] flex-col items-center gap-0.5 rounded-2xl border border-white/10 bg-white/[0.03] px-6 py-3 text-center">
      <p className="font-mono text-lg font-bold tabular-nums">
        <span className="text-emerald-400">{boosters}</span>
        <span className="text-slate-500"> / {cap}</span>
      </p>
      <p className="text-xs text-slate-500">packs available</p>
      <p className="text-xs text-slate-400">
        {full ? (
          'Full stock'
        ) : (
          <>
            Next in{' '}
            <span className="font-mono tabular-nums text-emerald-300">
              {formatCountdownShort(nextRefillInMs)}
            </span>
          </>
        )}
      </p>
    </div>
  );
}
