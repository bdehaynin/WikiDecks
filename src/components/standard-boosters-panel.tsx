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
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Gift, Loader2, PackageOpen, Sparkles, Timer } from 'lucide-react';

import {
  errorMessage,
  getBoosters,
  openStandardBooster,
  startCheckout,
  type BoosterState,
} from '@/lib/api-client';
import type { PackOpening } from '@/lib/packs';
import { PACK_RECHARGE_PACKS, PACK_RECHARGE_PRICE_CENTS, formatCents } from '@/lib/products';
import { formatCountdownShort, formatNumber } from '@/lib/format';

import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { isTurnstileConfigured, TurnstileWidget } from './turnstile-widget';
import { BoosterReveal } from './booster-reveal';

function countdown(ms: number): string {
  if (ms <= 0) return 'Full stockpile';
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes <= 0) return `${seconds}s`;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export function StandardBoostersPanel() {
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
  const canOpen = (stock?.boosters ?? 0) > 0 && !isOpening && botCheckPassed;
  const exhausted = !isLoading && stock !== null && stock.boosters <= 0;

  async function open() {
    if (!canOpen) return;
    setIsOpening(true);
    setError(null);
    try {
      const result = await openStandardBooster(turnstileToken);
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
    <section aria-labelledby="standard-boosters" className="panel space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="standard-boosters"
            className="inline-flex items-center gap-2 text-sm font-semibold text-white"
          >
            <Gift className="h-4 w-4 text-emerald-400" aria-hidden />
            Standard boosters
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {isLoading || !stock ? (
              'Checking your stockpile…'
            ) : (
              <>
                <span className="font-mono tabular-nums text-white">
                  {stock.boosters}/{stock.cap}
                </span>{' '}
                stockpiled · one every {stock.refillMinutes ?? 10} min · next in{' '}
                {countdown(new Date(stock.nextRefillAt).getTime() - now)} · 5 cards, Rare-or-better
                guaranteed
              </>
            )}
          </p>
        </div>
        {exhausted ? null : (
          <button
            type="button"
            onClick={() => void open()}
            disabled={!canOpen}
            className="btn-primary"
            title={!botCheckPassed ? 'Complete the challenge first' : undefined}
          >
            {isOpening ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <PackageOpen className="h-4 w-4" aria-hidden />
            )}
            {isOpening ? 'Opening…' : 'Open standard booster'}
          </button>
        )}
      </div>

      {exhausted && stock ? (
        <ExhaustedStockpile
          cap={stock.cap}
          nextRefillInMs={new Date(stock.nextRefillAt).getTime() - now}
          isRecharging={isRecharging}
          onRecharge={() => void recharge()}
        />
      ) : null}

      {isTurnstileConfigured ? (
        <TurnstileWidget onVerify={setTurnstileToken} resetSignal={turnstileSignal} />
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {opening ? <BoosterReveal opening={opening} /> : null}
    </section>
  );
}

/**
 * The 0-pack state: status badge with the live refill countdown, a vibrant
 * instant-recharge CTA (Stripe, 10 packs), and a subdued PRO card. The open
 * action is replaced - not merely dimmed - because there is nothing to
 * open until the stockpile refills or recharges.
 */
function ExhaustedStockpile({
  cap,
  nextRefillInMs,
  isRecharging,
  onRecharge,
}: {
  cap: number;
  nextRefillInMs: number;
  isRecharging: boolean;
  onRecharge: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-col items-center gap-1 rounded-xl bg-surface-sunken px-4 py-4 text-center ring-1 ring-surface-border">
        <p className="font-mono text-lg font-bold tabular-nums">
          <span className="text-emerald-400">0</span>
          <span className="text-slate-500"> / {cap}</span>
        </p>
        <p className="text-xs text-slate-500">paquets disponibles</p>
        <p className="text-xs text-slate-400">
          Prochain dans{' '}
          <span className="font-mono tabular-nums text-emerald-300">
            {formatCountdownShort(nextRefillInMs)}
          </span>
        </p>
      </div>

      <button
        type="button"
        onClick={onRecharge}
        disabled={isRecharging}
        className="w-full rounded-xl bg-emerald-400 px-4 py-3 text-sm font-bold text-emerald-950 transition-transform hover:scale-[1.01] disabled:opacity-50"
      >
        {isRecharging
          ? 'Redirection…'
          : `Rechargez ${PACK_RECHARGE_PACKS} paquets - ${formatCents(PACK_RECHARGE_PRICE_CENTS)}`}
      </button>

      <section
        aria-label="WikiDecks PRO"
        className="rounded-xl border border-violet-500/25 bg-violet-500/[0.06] p-4"
      >
        <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Sparkles className="h-4 w-4 text-violet-300" aria-hidden />
          WikiDecks PRO
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          Débloque paquets accélérés, pack premium quotidien, vue du marché, plus de défis et
          d&apos;enchères actives.
        </p>
        <ul className="mt-2 space-y-1.5 text-xs text-slate-300">
          <li className="flex items-start gap-2">
            <Timer className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden />
            Paquets plus vite - un nouveau paquet toutes les 3 minutes au lieu de 10.
          </li>
          <li className="flex items-start gap-2">
            <Gift className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden />
            Pack PRO chaque jour - 15 cartes de rareté ++, gratuit une fois par jour.
          </li>
        </ul>
      </section>
    </div>
  );
}
