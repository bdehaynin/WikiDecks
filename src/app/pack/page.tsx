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
    // The pre-open experience fits one viewport height (sticky top bar /
    // app-shell chrome accounted for) with no page scroll, at every size -
    // header, carousel, action and counter stack compactly. Opened results
    // scroll inside their own container instead. The stage background (the
    // bordered, glowing card) now wraps the whole thing - title through
    // stock counter - instead of just the carousel, so it reads as one
    // surface filling the page section next to the sidebar.
    <div className="flex h-[calc(100dvh-5rem)] flex-col overflow-hidden lg:h-[calc(100dvh-7rem)]">
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--stage-bg)] shadow-[var(--shadow-raised-lg)] sm:rounded-3xl">
        {/* The theme's diagonal lavender split, spanning the full stage.
            The radial glow lives in PackCarousel instead, scoped to the
            carousel's own box - this card is much taller than that track
            (it runs title-to-footer), so a glow positioned against the
            whole card's height would drift off the actual booster covers
            whenever the header or the panel below changes size. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(115deg, transparent 52%, var(--stage-split) 52%, var(--stage-split) 100%)',
          }}
        />

        <header className="relative shrink-0 px-4 pt-3 text-center sm:px-6 sm:pt-4">
          <h1 className="text-xl font-bold tracking-tight text-ink md:text-2xl">Open a Pack</h1>
          <p className="mt-0.5 text-xs text-ink-secondary md:mt-1 md:text-sm">
            Choose a booster and discover your next cards
          </p>
          <div className="mt-1">
            <PackOddsModal tables={tables} />
          </div>
        </header>

        {/* -------------------------------------------------- Stage + carousel */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-3 pt-2 sm:px-6 sm:pb-4 sm:pt-3">
          <PackShowcase
            packs={PACKS}
            themes={CORE_THEMED_PACKS}
            featured={featuredTheme(Date.now())}
            initialPackId={initialPackId}
          />
        </div>
      </div>
    </div>
  );
}
