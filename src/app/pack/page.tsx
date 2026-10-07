import Link from 'next/link';
import { Coins } from 'lucide-react';

import { PACKS, getPack, packOddsForTier, totalWeight } from '@/lib/packs';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { PackPurchasePanel } from '@/components/pack-purchase-panel';
import { FreeBoostersPanel } from '@/components/free-boosters-panel';
import { PerkClaims } from '@/components/perk-claims';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Booster Packs',
  description:
    'Open Wikipedia-powered booster packs: rarity from real pageviews, ATK from article length.',
};

export default async function PackPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const requested = Array.isArray(params['packId']) ? params['packId'][0] : params['packId'];

  // Unknown ids fall back to the cheapest pack instead of 404-ing, so a stale
  // bookmark still shows something useful.
  const active = PACKS.some((pack) => pack.id === requested) ? getPack(requested!) : PACKS[0]!;

  /*
   * No pack is opened here.
   *
   * This page used to call `openPack()` directly, which drew a pack from the
   * catalogue and revealed it for free — no coins, no `UserCard` rows. The
   * opening is now server-side in `POST /api/packs/purchase`, and the client
   * drives it from `PackPurchasePanel`. That also means this page no longer
   * needs the catalogue at all, so it renders instantly instead of waiting on
   * a database read.
   */

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Booster packs</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">
          Packs are bought with coins and minted on the server, so a pull cannot be re-rolled. Odds
          below are the real per-card probabilities for this pack.
        </p>
      </header>

      {/* ------------------------------------------------------ Pack selector */}
      <nav aria-label="Choose a pack" className="grid gap-3 sm:grid-cols-3">
        {PACKS.map((pack) => {
          const isActive = pack.id === active.id;
          return (
            <Link
              key={pack.id}
              href={`/pack?packId=${pack.id}`}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'rounded-xl border p-4 transition-colors',
                isActive
                  ? `${pack.accent} bg-gradient-to-br ring-1 ring-white/20`
                  : 'border-surface-border bg-surface-raised/60 hover:border-slate-500',
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <h2
                  className={cn(
                    'text-sm font-semibold',
                    isActive ? 'text-white' : 'text-slate-300',
                  )}
                >
                  {pack.name}
                </h2>
                <span className="flex items-center gap-1 font-mono text-xs tabular-nums text-amber-300">
                  <Coins className="h-3.5 w-3.5" aria-hidden />
                  {formatNumber(pack.cost)}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {pack.cardCount} cards ·{' '}
                {packOddsForTier(pack, 'LEGENDARY') > 0
                  ? `${packOddsForTier(pack, 'LEGENDARY').toFixed(1)}% Legendary`
                  : 'no Legendary'}
              </p>
            </Link>
          );
        })}
      </nav>

      {/* ------------------------------------------------------------- Odds */}
      <section aria-labelledby="odds" className="panel p-5">
        <h2 id="odds" className="text-sm font-semibold text-white">
          {active.name} odds
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Chance of pulling at least one of each tier across {active.cardCount} cards.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm">
            <thead>
              <tr className="border-b border-surface-border text-left text-[11px] uppercase tracking-wider text-slate-500">
                <th scope="col" className="py-2 pr-4 font-medium">
                  Rarity
                </th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">
                  Per card
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  Per pack
                </th>
              </tr>
            </thead>
            <tbody>
              {RARITY_TIERS.map((tier) => {
                const perCard =
                  active.weights[tier] <= 0
                    ? 0
                    : (active.weights[tier] / totalWeight(active.weights)) * 100;
                return (
                  <tr key={tier} className="border-b border-surface-border/40 last:border-0">
                    <th scope="row" className="py-2 pr-4 text-left font-medium text-slate-300">
                      {RARITY_LABELS[tier]}
                    </th>
                    <td className="py-2 pr-4 text-right font-mono tabular-nums text-slate-400">
                      {perCard.toFixed(perCard < 1 ? 2 : 1)}%
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-white">
                      {packOddsForTier(active, tier).toFixed(
                        packOddsForTier(active, tier) < 1 ? 2 : 1,
                      )}
                      %
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ------------------------------------------------------------ Reveal */}
      <PackPurchasePanel pack={active} />

      {/* -------------------------------------------------- Free boosters */}
      <FreeBoostersPanel />

      {/* -------------------------------------------------- Free daily perks */}
      <PerkClaims />
    </div>
  );
}
