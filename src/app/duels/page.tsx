import { Suspense } from 'react';

import { DuelsView } from '@/components/duels-view';

export const metadata = {
  title: 'Duels',
  description:
    'Field a card, answer quiz questions from real article stats, and mint coins for the win.',
};

/**
 * The arena is fully client-driven (session-gated fetches, staged flow), so
 * this page holds no data-fetching logic of its own — same split as
 * `/collection`. Static shell, dynamic island. `useSearchParams` in the view
 * (for `?rival=` duel invites) needs the Suspense boundary below.
 */
export default function DuelsPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-white">Duels</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">
          Field a card against the house deck or a rival&apos;s champion, prove your knowledge in
          the quiz round, and mint coins for the win.
        </p>
      </header>

      <Suspense>
        <DuelsView />
      </Suspense>
    </div>
  );
}
