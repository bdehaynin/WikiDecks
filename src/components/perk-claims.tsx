'use client';

/**
 * components/perk-claims.tsx
 * ---------------------------------------------------------------------------
 * Free-pack and daily-PRO-pack claims on the pack page.
 *
 * Both actions are server-enforced (cooldowns, PRO status, 24h window); this
 * component only renders states. The server is the authority twice over: the
 * buttons it shows are hints, and a forged request still gets a 429/403.
 *
 * Successful claims return a `PackOpening`, so the reveal reuses the same
 * `BoosterReveal` animation as paid packs.
 */

import { useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Crown, Gift, Loader2, Timer } from 'lucide-react';

import type { PackOpening } from '@/lib/packs';
import { ApiError, claimFreePack, claimProDailyPack, errorMessage } from '@/lib/api-client';
import { TIER_LIMITS } from '@/lib/pro';
import { usePlayer } from './player-provider';
import { BoosterReveal } from './booster-reveal';

export function PerkClaims() {
  const { status } = useSession();
  const { isPro } = usePlayer();

  if (status === 'loading') {
    return (
      <div className="panel flex h-24 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (status !== 'authenticated') return null;

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <FreePackClaim isPro={isPro} />
      <ProDailyClaim isPro={isPro} />
    </div>
  );
}

function FreePackClaim({ isPro }: { isPro: boolean }) {
  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [granted, setGranted] = useState<number | null>(null);
  const [nextClaimAt, setNextClaimAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const cooldownMinutes = Math.round(
    (isPro ? TIER_LIMITS.PRO.freePackCooldownMs : TIER_LIMITS.FREE.freePackCooldownMs) / 60_000,
  );

  async function claim() {
    setIsBusy(true);
    setError(null);
    try {
      const result = await claimFreePack();
      setOpening(result.opening);
      setGranted(result.granted);
      setNextClaimAt(result.nextClaimAt);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 429) {
        const retryAt = (cause.body as { nextClaimAt?: string } | null)?.nextClaimAt ?? null;
        setNextClaimAt(retryAt);
        setError(cause.message);
        return;
      }
      setError(errorMessage(cause, 'Could not claim the free pack.'));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <div className="panel p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-white">
        <Gift className="h-4 w-4 text-green-400" aria-hidden />
        Free pack
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        A free Starter Folio every {cooldownMinutes} minutes{isPro ? ' with PRO' : ''}.
      </p>

      {!opening ? (
        <button
          type="button"
          onClick={() => void claim()}
          disabled={isBusy}
          className="btn-ghost mt-4"
        >
          {isBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {isBusy ? 'Claiming…' : 'Claim free pack'}
        </button>
      ) : (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-slate-400">
            Granted {granted} new card{granted === 1 ? '' : 's'}
            {nextClaimAt ? (
              <>
                {' '}
                · next free pack <span className="font-mono">{nextClaimAt}</span>
              </>
            ) : null}
          </p>
          <BoosterReveal opening={opening} />
        </div>
      )}

      {error ? (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <Timer className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ProDailyClaim({ isPro }: { isPro: boolean }) {
  const [opening, setOpening] = useState<PackOpening | null>(null);
  const [nextClaimAt, setNextClaimAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  async function claim() {
    setIsBusy(true);
    setError(null);
    try {
      const result = await claimProDailyPack();
      setOpening(result.opening);
      setNextClaimAt(result.nextClaimAt);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 429) {
        setNextClaimAt((cause.body as { nextClaimAt?: string } | null)?.nextClaimAt ?? null);
      }
      setError(errorMessage(cause, 'Could not claim the daily PRO pack.'));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <div className="panel overflow-hidden">
      <div className="bg-gradient-to-r from-amber-400/15 to-transparent px-5 pt-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <Crown className="h-4 w-4 text-amber-400" aria-hidden />
          Daily PRO pack
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          {TIER_LIMITS.PRO.proDailyPackSize} high-rarity cards, once a day.
        </p>
      </div>

      <div className="p-5">
        {!isPro ? (
          <div>
            <p className="text-sm text-slate-400">
              This pack is reserved for PRO members — along with 3-minute cooldowns, 10 auction
              slots and full market history.
            </p>
            <Link href="/pro" className="btn-primary mt-4">
              <Crown className="h-4 w-4" aria-hidden />
              Get PRO — $9.99 USD/month
            </Link>
          </div>
        ) : !opening ? (
          <button
            type="button"
            onClick={() => void claim()}
            disabled={isBusy}
            className="btn-primary"
          >
            {isBusy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Crown className="h-4 w-4" aria-hidden />
            )}
            {isBusy ? 'Claiming…' : 'Claim daily PRO pack'}
          </button>
        ) : (
          <BoosterReveal opening={opening} />
        )}

        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
          >
            {error}
            {error.includes('PRO perk') ? (
              <Link href="/pro" className="ml-1 underline underline-offset-2">
                Upgrade
              </Link>
            ) : null}
          </p>
        ) : null}

        <p className="mt-3 text-[11px] text-slate-600">
          {nextClaimAt ? (
            <>
              Next claim available:{' '}
              <span className="font-mono">
                {new Date(nextClaimAt).toLocaleString('en-CA', {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </span>
            </>
          ) : (
            'Claimable now — resets 24 hours after each claim.'
          )}
        </p>
      </div>
    </div>
  );
}
