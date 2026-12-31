'use client';

/**
 * components/collection-tabs.tsx
 * ---------------------------------------------------------------------------
 * The four views of the Collection section: owned cards, trade-up, the
 * wishlist and the category sets. Real links, so each view keeps its own URL.
 */

import { usePathname } from 'next/navigation';

import { EarlyLink } from './early-link';
import { SECTION_TABS, sectionTab } from './section-tabs';

const TABS = [
  { href: '/collection', label: 'My cards' },
  { href: '/collection/trade-up', label: 'Trade up' },
  { href: '/collection/wishlist', label: 'Wishlist' },
  { href: '/collection/sets', label: 'Sets' },
] as const;

export function CollectionTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Collection sections" className={SECTION_TABS}>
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
