import Link from 'next/link';
import { redirect } from 'next/navigation';

import { TacticalDuelsView } from '@/components/tactical-duels-view';
import { BattleRoomsView } from '@/components/battle-rooms-view';
import { getCurrentUserId } from '@/lib/auth/session';
import { hasRunningLegacyMatch } from '@/lib/server/legacy-duels';

export const metadata = {
  title: 'Duels',
  description: 'Finish a duel or group battle that started before battles moved.',
};

export const dynamic = 'force-dynamic';

/**
 * Retired: battles now live on /battle. Players who still have a tactical
 * duel or a group battle room in progress (or a pending challenge or invite)
 * can finish it here; nothing new can be started. Everyone else is sent to
 * /battle.
 */
export default async function DuelsPage() {
  const userId = await getCurrentUserId();
  if (!userId || !(await hasRunningLegacyMatch(userId))) redirect('/battle');
  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Duels</h1>
        <p className="panel p-4 text-sm text-ink-secondary">
          Duels have moved to{' '}
          <Link href="/battle" className="font-semibold text-blue-600 dark:text-blue-300">
            Battle
          </Link>
          . You can finish the matches you already started here; new battles start on the Battle
          page.
        </p>
      </header>

      <section aria-label="Tactical duels" className="space-y-4">
        <h2 className="text-lg font-semibold text-ink">Tactical duels</h2>
        <TacticalDuelsView />
      </section>

      <section aria-label="Group battles" className="space-y-4">
        <h2 className="text-lg font-semibold text-ink">Group battles</h2>
        <BattleRoomsView />
      </section>
    </div>
  );
}
