import { CORE_THEMED_PACKS, CORE_THEMED_PACKS_ON_SALE } from '@/lib/packs/themed';
import { BOOSTERS_PATH } from '@/lib/api-client';
import { askEarlyScript, askGroupEarlyScript } from '@/lib/early-session';
import type { GroupedRead } from '@/lib/grouped-requests';
import { isRecapSeason } from '@/lib/season-recap';
import { rotatingPacksOnSale } from '@/lib/packs/rotation';
import { getMonthlyEditions } from '@/lib/packs/monthly';

import { PackShowcase } from '@/components/pack-carousel';
import { FirstSteps } from '@/components/first-steps-list';
import { PackOddsModal } from '@/components/pack-odds-modal';
import {
  PACK_ACTIONS_MIN_HEIGHT,
  PACK_LINE_HEIGHT,
  PACK_TRACK_HEIGHT,
} from '@/components/pack-stage-size';
import { PackHelpProvider } from '@/components/pack-help-context';
import { RecapChip } from '@/components/season-recap-story';
import { DailyCheckInChip } from '@/components/daily-check-in';
import { getActiveSourceIndex } from '@/lib/server/catalogue-source-index';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Packs',
  description: 'Open packs of cards made from Wikipedia articles.',
};

/** The small reads the page and its frame make as soon as the player is known. */
const FIRST_READS: GroupedRead[] = [
  'balance',
  'settings',
  'tags',
  'gifts',
  'steps',
  'notices',
  'rewards',
  'daily',
  'themes',
];

/** The ladder cards are graded on now; null falls back to the fixed one in `lib/cards/rarity`. */
async function activeRarityThresholds() {
  try {
    return (await getActiveSourceIndex())?.thresholds ?? undefined;
  } catch {
    return undefined;
  }
}

export default async function PackPage() {
  const thresholds = await activeRarityThresholds();
  /*
   * No pack is opened here.
   *
   * Openings are server-side (`POST /api/packs/open-themed` for themed packs,
   * `POST /api/packs/open-free` for the stockpiled free booster), and the
   * client drives them from the stage panels. That also means this page no
   * longer needs the catalogue at all. Its one read is the active source
   * index's rarity ladder for the help window, cached for a minute.
   */

  return (
    // The stage fills at least the available viewport, then grows with its
    // contents. In particular, empty-stock restock and PRO actions extend
    // the themed surface below the carousel instead of squeezing the covers.
    // On a wide screen the holiday snowbank (1.5rem, fixed to the bottom edge) would cover the
    // stage's last row, the pack counter: the stage stops above it while it shows.
    <div className="group/packs flex min-h-[calc(100dvh-8.5rem)] flex-col xl:[html[data-season=holidays]_&]:min-h-[calc(100dvh-10.5rem)]">
      {/* The app opens here, and a pack only opens once their number is known: ask for it early. */}
      <script
        dangerouslySetInnerHTML={{
          __html: `${askEarlyScript(BOOSTERS_PATH)};${askGroupEarlyScript([
            ...FIRST_READS,
            ...(isRecapSeason(new Date()) ? (['recap'] as const) : []),
          ])}`,
        }}
      />
      <FirstSteps page="pack" />
      <PackHelpProvider>
        {/* The panel keeps one size while a pack is picked, opened and revealed. Its rows are the
            title, the chips and the packs; a revealed card covers the last two, whose height stays. */}
        <div className="group/stage relative grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_1fr] overflow-hidden rounded-2xl border border-[var(--border)] [background:var(--stage-bg)] [box-shadow:var(--shadow-raised-lg)] sm:rounded-3xl">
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

          {/* While a pack is open (`data-pack-reveal`) only the title shows, and
            not even that on a phone held sideways:
            the chips give their place to the revealed card. */}
          <header className="contents text-center">
            <div className="relative col-start-1 row-start-1 flex justify-center px-4 pt-3 short:group-has-[[data-pack-reveal]]/stage:invisible sm:px-6 sm:pt-4">
              {/* The "?" hangs off the title, which stays centered over the packs. */}
              <div className="relative">
                <h1 className="text-xl font-bold tracking-tight text-ink md:text-2xl">
                  Open a Pack
                </h1>
                <div className="absolute inset-y-0 left-full ml-2 flex items-center group-has-[[data-pack-reveal]]/stage:invisible">
                  <PackOddsModal thresholds={thresholds} />
                </div>
              </div>
            </div>
            <div className="relative col-start-1 row-start-2 mt-1 flex min-h-6 flex-wrap items-center justify-center gap-2 px-4 group-has-[[data-pack-reveal]]/stage:invisible sm:px-6">
              {/* A newcomer with no pack opened yet has no season to look back on. */}
              <div className="contents group-has-[[data-first-visit-guide]]/packs:hidden">
                <RecapChip />
              </div>
              <DailyCheckInChip />
            </div>
          </header>

          {/* -------------------------------------------------- Stage + carousel */}
          {/* On an upright tablet the packs and the cards sit lower, not all at the top.
              On a wide screen the revealed cards do too: they are shorter than the packs. */}
          <div className="relative col-start-1 row-start-3 flex min-w-0 flex-col px-4 pb-3 pt-2 group-has-[[data-pack-reveal]]/stage:row-start-2 group-has-[[data-pack-reveal]]/stage:row-end-4 tall:!pt-[calc((100dvh-55rem)*.38)] short:group-has-[[data-pack-reveal]]/stage:row-start-1 sm:px-6 sm:pb-4 sm:pt-3 lg:group-has-[[data-pack-reveal]]/stage:pt-[max(0.75rem,calc((100dvh-40rem)*.4))]">
            <PackShowcase
              themes={CORE_THEMED_PACKS_ON_SALE ? CORE_THEMED_PACKS : rotatingPacksOnSale()}
              monthlyEditions={getMonthlyEditions()}
            />
          </div>

          {/* The room the packs need, kept while a card is on screen or another pack is
              picked. Same padding and gap as the packs above. */}
          <div
            aria-hidden
            className="pointer-events-none invisible col-start-1 row-start-3 flex flex-col gap-2 pb-3 pt-2 tall:!pt-[calc((100dvh-55rem)*.38)] sm:pb-4 sm:pt-3"
          >
            <div className={PACK_TRACK_HEIGHT} />
            <div
              className={`hidden group-has-[[data-pack-line]]/stage:block ${PACK_LINE_HEIGHT}`}
            />
            <div className={PACK_ACTIONS_MIN_HEIGHT} />
          </div>
        </div>
      </PackHelpProvider>
    </div>
  );
}
