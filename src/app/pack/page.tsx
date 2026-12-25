import { CORE_THEMED_PACKS, CORE_THEMED_PACKS_ON_SALE } from '@/lib/packs/themed';
import { rotatingPacksOnSale } from '@/lib/packs/rotation';
import { getMonthlyEditions } from '@/lib/packs/monthly';

import { PackShowcase } from '@/components/pack-carousel';
import { FirstStepsBanner } from '@/components/first-steps-banner';
import { PackOddsModal } from '@/components/pack-odds-modal';
import { PackHelpProvider } from '@/components/pack-help-context';
import { RecapChip } from '@/components/season-recap-story';
import { DailyCheckInChip } from '@/components/daily-check-in';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Packs',
  description: 'Open packs of cards made from Wikipedia articles.',
};

export default async function PackPage() {
  /*
   * No pack is opened here.
   *
   * Openings are server-side (`POST /api/packs/open-themed` for themed packs,
   * `POST /api/packs/open-free` for the stockpiled free booster), and the
   * client drives them from the stage panels. That also means this page no
   * longer needs the catalogue at all, so it renders instantly instead of
   * waiting on a database read.
   */

  return (
    // The stage fills at least the available viewport, then grows with its
    // contents. In particular, empty-stock restock and PRO actions extend
    // the themed surface below the carousel instead of squeezing the covers.
    <div className="group/packs flex min-h-[calc(100dvh-8.5rem)] flex-col">
      <FirstStepsBanner />
      <PackHelpProvider>
        <div className="group/stage relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border)] [background:var(--stage-bg)] [box-shadow:var(--shadow-raised-lg)] sm:rounded-3xl">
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

          {/* While a pack is open (`data-pack-reveal`) only the title stays, and
            not even that on a phone held sideways:
            the chips give their height to the revealed card. */}
          <header className="relative shrink-0 px-4 pt-3 text-center sm:px-6 sm:pt-4 [@media(max-height:500px)]:group-has-[[data-pack-reveal]]/stage:hidden">
            <h1 className="text-xl font-bold tracking-tight text-ink md:text-2xl">Open a Pack</h1>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2 group-has-[[data-pack-reveal]]/stage:hidden">
              <PackOddsModal />
              {/* A newcomer on the first-visit guide has no season to look back on. */}
              <div className="contents group-has-[[data-first-visit-guide]]/packs:hidden">
                <RecapChip />
              </div>
              <DailyCheckInChip />
            </div>
          </header>

          {/* -------------------------------------------------- Stage + carousel */}
          {/* On an upright tablet the packs and the cards sit lower, not all at the top.
              On a wide screen the revealed cards do too: they are shorter than the packs. */}
          <div className="relative flex flex-1 flex-col px-4 pb-3 pt-2 tall:!pt-[calc((100dvh-55rem)*.38)] sm:px-6 sm:pb-4 sm:pt-3 lg:group-has-[[data-pack-reveal]]/stage:pt-[max(0.75rem,calc((100dvh-40rem)*.4))]">
            <PackShowcase
              themes={CORE_THEMED_PACKS_ON_SALE ? CORE_THEMED_PACKS : rotatingPacksOnSale()}
              monthlyEditions={getMonthlyEditions()}
            />
          </div>
        </div>
      </PackHelpProvider>
    </div>
  );
}
