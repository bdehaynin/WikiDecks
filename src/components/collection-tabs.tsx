'use client';

/**
 * components/collection-tabs.tsx
 * ---------------------------------------------------------------------------
 * The four views of the Collection section: owned cards, trade-up, the
 * wishlist and the category sets. Real links, so each view keeps its own URL.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/cn';

const TABS = [
  { href: '/collection', label: 'My cards' },
  { href: '/collection/trade-up', label: 'Trade up' },
  { href: '/collection/wishlist', label: 'Wishlist' },
  { href: '/collection/sets', label: 'Sets' },
] as const;

export function CollectionTabs() {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Collection sections"
      className="flex w-full flex-wrap gap-1 rounded-xl bg-surface-sunken p-1 ring-1 ring-inset ring-surface-border sm:w-fit"
    >
      {TABS.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex-1 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-center text-sm font-medium transition-colors sm:flex-none sm:px-3',
              active ? 'bg-surface-raised text-ink shadow' : 'text-ink-muted hover:text-ink-body',
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
