'use client';

/**
 * components/rewards-tabs.tsx
 * ---------------------------------------------------------------------------
 * The two views of the Rewards section. Real links, so each view keeps its
 * own address, like the Collection tabs.
 */

import { usePathname } from 'next/navigation';

import { EarlyLink } from './early-link';
import { SECTION_TABS, sectionTab } from './section-tabs';

const TABS = [
  { href: '/rewards', label: 'Rewards' },
  { href: '/rewards/rankings', label: 'Rankings' },
] as const;

export function RewardsTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Rewards sections" className={SECTION_TABS}>
      {TABS.map((tab) => {
        const active = pathname === tab.href;
        return (
          <EarlyLink
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={sectionTab(active)}
          >
            {tab.label}
          </EarlyLink>
        );
      })}
    </nav>
  );
}
