import { Suspense } from 'react';

import { DuelsView } from '@/components/duels-view';
import { TacticalDuelsView } from '@/components/tactical-duels-view';
import { BattleRoomsView } from '@/components/battle-rooms-view';

export const metadata = {
  title: 'Duels',
  description: 'Battle with your cards and answer quiz questions to earn WikiCoins.',
};

/**
 * The arena is fully client-driven (session-gated fetches, staged flow), so
 * this page holds no data-fetching logic of its own - same split as
 * `/collection`. Static shell, dynamic island. `useSearchParams` in the view
 * (for `?rival=` duel invites) needs the Suspense boundary below.
 */
export default function DuelsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Duels</h1>
      </header>

      <Suspense>
        <DuelsView />
      </Suspense>

      <section aria-label="Tactical duels" className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Tactical duels</h2>
          <p className="mt-0.5 text-sm text-slate-400">
            Challenge another player with a team of three cards.
          </p>
        </div>
        <TacticalDuelsView />
      </section>

      <section aria-label="Group battles" className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-white">Group battles</h2>
          <p className="mt-0.5 text-sm text-slate-400">Play quiz rounds with up to 15 players.</p>
        </div>
        <BattleRoomsView />
      </section>
    </div>
  );
}
