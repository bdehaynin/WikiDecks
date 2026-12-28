'use client';

/**
 * components/rewards-tabs.tsx
 * ---------------------------------------------------------------------------
 * The three views of the Rewards section. Real links, so each view keeps its
 * own address, like the Collection tabs.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { SECTION_TABS, sectionTab } from './section-tabs';

const TABS = [
  { href: '/rewards', label: 'This week' },
  { href: '/rewards/achievements', label: 'Achievements' },
  { href: '/rewards/rankings', label: 'Rankings' },
] as const;

export function RewardsTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Rewards sections" className={SECTION_TABS}>
      {TABS.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={sectionTab(active)}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
