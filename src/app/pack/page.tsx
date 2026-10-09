import {
  FREE_BOOSTER_CARD_COUNT,
  FREE_BOOSTER_DEFINITION,
  OFFICIAL_DROP_WEIGHTS,
  PACKS,
  packOddsForTier,
  totalWeight,
} from '@/lib/packs';
import { CORE_THEMED_PACKS, featuredTheme } from '@/lib/packs/themed';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';

import { PackShowcase } from '@/components/pack-carousel';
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

  // Unknown ids fall back to the free stage instead of 404-ing, so a stale
  // bookmark still shows something useful.
  const initialPackId = PACKS.some((pack) => pack.id === requested) ? requested! : null;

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
   * client drives them from the stage panels. That also means this page no
   * longer needs the catalogue at all, so it renders instantly instead of
   * waiting on a database read.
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

      {/* -------------------------------------------------- Stage + carousel */}
      <PackShowcase
        packs={PACKS}
        themes={CORE_THEMED_PACKS}
        featured={featuredTheme(Date.now())}
        initialPackId={initialPackId}
      />

      {/* -------------------------------------------------- Free daily perks */}
      <PerkClaims />
    </div>
  );
}
