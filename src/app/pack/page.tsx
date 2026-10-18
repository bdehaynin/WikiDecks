import {
  STANDARD_BOOSTER_CARD_COUNT,
  STANDARD_BOOSTER_DEFINITION,
  OFFICIAL_DROP_WEIGHTS,
  PACKS,
  totalWeight,
  getPack,
} from '@/lib/packs';
import { TIER_LIMITS } from '@/lib/pro';
import { CORE_THEMED_PACKS, featuredTheme } from '@/lib/packs/themed';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';

import { PackShowcase } from '@/components/pack-carousel';
import { PackOddsModal, type OddsTable } from '@/components/pack-odds-modal';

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
  const premium = getPack('encyclopedic-vault');
  const tables: OddsTable[] = [
    oddsTable(
      'pro-daily',
      'Daily PRO Pack',
      TIER_LIMITS.PRO.proDailyPackSize,
      (tier) => (premium.weights[tier] / totalWeight(premium.weights)) * 100,
      'Available once every 24 hours with an active PRO membership.',
    ),
    ...PACKS.map((pack) =>
      oddsTable(
        pack.id,
        pack.name,
        pack.cardCount,
        (tier) =>
          pack.weights[tier] <= 0 ? 0 : (pack.weights[tier] / totalWeight(pack.weights)) * 100,
        null,
      ),
    ),
    oddsTable(
      STANDARD_BOOSTER_DEFINITION.id,
      STANDARD_BOOSTER_DEFINITION.name,
      STANDARD_BOOSTER_CARD_COUNT,
      (tier) => (OFFICIAL_DROP_WEIGHTS[tier] / officialTotal) * 100,
      'Every standard booster holds at least one Uncommon or better. One Common is upgraded if needed.',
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
    // Mobile-first stage: the pre-open experience fits one viewport height
    // (sticky top bar accounted for) with no page scroll - header, swipe
    // strip, artwork, action and counter stack compactly. Opened results
    // scroll inside their own container instead. Desktop keeps the roomy
    // spaced layout.
    <div className="flex h-[calc(100dvh-5rem)] flex-col gap-2 overflow-hidden md:h-auto md:gap-0 md:space-y-8 md:overflow-visible">
      <header className="shrink-0 text-center">
        <h1 className="text-xl font-bold tracking-tight text-ink md:text-2xl">Open a Pack</h1>
        <p className="mt-0.5 text-xs text-ink-secondary md:mt-1 md:text-sm">
          Choose a booster and discover your next cards
        </p>
        <div className="mt-1 md:mt-2">
          <PackOddsModal tables={tables} />
        </div>
      </header>

      {/* -------------------------------------------------- Stage + carousel */}
      <div className="min-h-0 flex-1 overflow-y-auto md:overflow-visible">
        <PackShowcase
          packs={PACKS}
          themes={CORE_THEMED_PACKS}
          featured={featuredTheme(Date.now())}
          initialPackId={initialPackId}
        />
      </div>
    </div>
  );
}
