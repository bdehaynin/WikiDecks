'use client';

/**
 * components/standard-boosters-panel.tsx
 * ---------------------------------------------------------------------------
 * The standard-booster stockpile: live count, refill countdown, and opening.
 *
 * One booster accrues per period up to 10 (10 min standard, 3 min PRO — see
 * `lib/boosters.ts` and `TIER_LIMITS`); each
 * opening spends one and mints 5 cards on the official drop rates with a
 * guaranteed Rare-or-better floor. Openings carry a single-use Turnstile
 * token like paid purchases — standard packs are the most farmable surface.
 *
 * The countdown ticks every second from the server-provided refill stamp.
 * When it crosses zero below the cap, the stockpile is re-read (the server
 * is the authority on accrual — the client never increments the count
 * itself), which resets the cooldown for the next pack.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Gift, Loader2, PackageOpen } from 'lucide-react';

import {
  errorMessage,
  getBoosters,
  openStandardBooster,
  type BoosterState,
} from '@/lib/api-client';
import type { PackOpening } from '@/lib/packs';
import { formatNumber } from '@/lib/format';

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
      </div>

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
