import type { ReactNode } from 'react';

import { RewardsShell } from '@/components/rewards-shell';

/** One title, one tab bar and one "rewards ready" banner over the three tabs. */
export default function RewardsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight text-ink">Rewards</h1>
      </header>
      <RewardsShell>{children}</RewardsShell>
    </div>
  );
}
