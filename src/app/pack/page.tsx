import Link from 'next/link';
import { Coins, Crown } from 'lucide-react';

import {
  FREE_BOOSTER_CARD_COUNT,
  FREE_BOOSTER_DEFINITION,
  OFFICIAL_DROP_WEIGHTS,
  PACKS,
  getPack,
  packOddsForTier,
  totalWeight,
} from '@/lib/packs';
import { CORE_THEMED_PACKS, FEATURED_ROTATION_MS, featuredTheme } from '@/lib/packs/themed';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { PackPurchasePanel } from '@/components/pack-purchase-panel';
import { FreeBoostersPanel } from '@/components/free-boosters-panel';
import { ThemedPacksPanel } from '@/components/themed-packs-panel';
import { PackOddsModal, type OddsTable } from '@/components/pack-odds-modal';
import { PerkClaims } from '@/components/perk-claims';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Booster Packs',
  description:
    'Open Wikipedia-powered booster packs: rarity from real pageviews, ATK from article length.',
};

function oddsTable(
  id: string,
  name: string,
  cardCount: number,
  perCard: (tier: (typeof RARITY_TIERS)[number]) => number,
  perPack: (tier: (typeof RARITY_TIERS)[number]) => number,
  note: string | null,
): OddsTable {
  return {
    id,
    name,
    cardCount,
    note,
    rows: RARITY_TIERS.map((tier) => ({
      tier,
      label: RARITY_LABELS[tier],
      perCard: perCard(tier),
      perPack: perPack(tier),
    })),
  };
}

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
  const nowMs = Date.now();
  const featured = featuredTheme(nowMs);
  const featuredUntil = new Date(
    Math.floor(nowMs / FEATURED_ROTATION_MS) * FEATURED_ROTATION_MS + FEATURED_ROTATION_MS,
  ).toLocaleDateString();

  const officialTotal = totalWeight(OFFICIAL_DROP_WEIGHTS);
  const tables: OddsTable[] = [
    ...PACKS.map((pack) =>
      oddsTable(
        pack.id,
        pack.name,
        pack.cardCount,
        (tier) =>
          pack.weights[tier] <= 0 ? 0 : (pack.weights[tier] / totalWeight(pack.weights)) * 100,
        (tier) => packOddsForTier(pack, tier),
        null,
      ),
    ),
    oddsTable(
      FREE_BOOSTER_DEFINITION.id,
      FREE_BOOSTER_DEFINITION.name,
      FREE_BOOSTER_CARD_COUNT,
      (tier) => (OFFICIAL_DROP_WEIGHTS[tier] / officialTotal) * 100,
      (tier) =>
        (1 - (1 - OFFICIAL_DROP_WEIGHTS[tier] / officialTotal) ** FREE_BOOSTER_CARD_COUNT) * 100,
      'Every free booster holds at least one Rare or better.',
    ),
  ];

  /*
   * No pack is opened here.
   *
   * Openings are server-side (`POST /api/packs/purchase` for paid packs,
   * `POST /api/packs/open-free` for the stockpiled free booster), and the
   * client drives them from `PackPurchasePanel` / `FreeBoostersPanel`. That
   * also means this page no longer needs the catalogue at all, so it renders
   * instantly instead of waiting on a database read.
   */

  return (
    <div className="space-y-8">
      <header className="text-center">
        <h1 className="text-2xl font-bold tracking-tight text-white">Open a Pack</h1>
        <p className="mt-1 text-sm text-slate-400">Discover 5 new Wikipedia cards</p>
        <div className="mt-2">
          <PackOddsModal tables={tables} />
        </div>
      </header>

      {/* ------------------------------------------------------------ Hero */}
      <section
        aria-label="Free booster"
        className="grid items-center gap-6 lg:grid-cols-[auto_1fr]"
      >
        <BoosterArtwork />
        <FreeBoostersPanel />
      </section>

      {/* ------------------------------------------------------ Paid packs */}
      <section aria-label="Paid boosters" className="space-y-4">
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

        <PackPurchasePanel pack={active} />
      </section>

      {/* ----------------------------------------------------- Themed shop */}
      <section aria-label="Themed boosters" className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Themed boosters</h2>
          <p className="mt-0.5 text-sm text-slate-400">
            Target one collection: every card belongs to it. Premium price for premium aim.
          </p>
        </div>
        <ThemedPacksPanel themes={CORE_THEMED_PACKS} />
      </section>

      {/* -------------------------------------------------- Featured theme */}
      <section aria-label="Featured theme" className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Featured collection</h2>
          <p className="mt-0.5 text-sm text-slate-400">
            Rotating weekly spotlight — {featured.name} through {featuredUntil}.
          </p>
        </div>
        <ThemedPacksPanel themes={[featured]} featuredSlug={featured.slug} />
      </section>

      {/* -------------------------------------------------------- PRO box */}
      <section
        aria-label="WikiDecks PRO"
        className="rounded-2xl border border-violet-500/40 bg-gradient-to-br from-violet-600/20 via-surface to-surface p-5 shadow-[0_0_40px_-10px_rgba(139,92,246,0.5)]"
      >
        <h2 className="inline-flex items-center gap-2 text-base font-bold text-white">
          <Crown className="h-5 w-5 text-amber-300" aria-hidden />
          WikiDecks PRO
        </h2>
        <ul className="mt-2 grid gap-1.5 text-sm text-slate-300 sm:grid-cols-2">
          <li>15-card premium pack, claimable daily</li>
          <li>Free pack every 3 minutes instead of 10</li>
          <li>10 auction slots instead of 5</li>
          <li>Full 30-day market history and price charts</li>
        </ul>
        <Link href="/pro" className="btn-primary mt-4 inline-flex">
          <Crown className="h-4 w-4" aria-hidden />
          Get PRO — $9.99 CAD/month
        </Link>
      </section>

      {/* -------------------------------------------------- Free daily perks */}
      <PerkClaims />
    </div>
  );
}

/**
 * Stylised physical booster pack, pure CSS: crimped top and bottom seals,
 * glossy body, centered WikiDecks emblem. Decorative, so screen readers skip
 * it entirely.
 */
function BoosterArtwork() {
  return (
    <div className="mx-auto w-44 shrink-0 -rotate-3" aria-hidden>
      <div className="overflow-hidden rounded-2xl bg-gradient-to-b from-slate-200 via-slate-100 to-slate-300 shadow-[0_18px_50px_-12px_rgba(139,92,246,0.55)] ring-1 ring-white/40">
        {/* Top crimp */}
        <div className="h-3 bg-[repeating-linear-gradient(45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
        <div className="relative px-4 py-6 text-center">
          {/* Gloss */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-white/60 via-transparent to-violet-300/30" />
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-violet-600 text-2xl font-bold text-white shadow-card">
            W
          </span>
          <p className="mt-2 text-xs font-black tracking-[0.2em] text-slate-700">WIKIDEX</p>
          <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            Free booster · 5 cards
          </p>
        </div>
        {/* Bottom crimp */}
        <div className="h-3 bg-[repeating-linear-gradient(-45deg,#cbd5e1_0_6px,#94a3b8_6px_12px)]" />
      </div>
    </div>
  );
}
