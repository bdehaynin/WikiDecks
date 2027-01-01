import type { ReactNode } from 'react';

import { RewardsShell } from '@/components/rewards-shell';
import { askGroupEarlyScript } from '@/lib/early-session';
import { FRAME_READS } from '@/lib/grouped-requests';

/** One title, one tab bar and one "rewards ready" banner over the three tabs. */
export default function RewardsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Rewards</h1>
      </header>
      {/* The quests and achievements are on the way while the page's code still loads. */}
      <script
        dangerouslySetInnerHTML={{
          __html: askGroupEarlyScript([...FRAME_READS, 'quests', 'achievements']),
        }}
      />
      <RewardsShell>{children}</RewardsShell>
    </div>
  );
}
