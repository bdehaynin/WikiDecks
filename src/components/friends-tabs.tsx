'use client';

/** The two views of the Friends section. Real links, so each keeps its own address. */

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { SECTION_TABS, sectionTab } from './section-tabs';
import { useUnreadMessages } from './use-unread-messages';

const TABS = [
  { href: '/friends', label: 'Friends' },
  { href: '/friends/messages', label: 'Messages' },
] as const;

export function FriendsTabs() {
  const pathname = usePathname();
  const unread = useUnreadMessages();
  return (
    <nav aria-label="Friends sections" className={SECTION_TABS}>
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
            {tab.href === '/friends/messages' && unread > 0 ? (
              <>
                <span
                  aria-hidden
                  className="ml-1.5 rounded-full bg-blue-500 px-1.5 py-px font-mono text-[10px] font-bold tabular-nums text-white"
                >
                  {unread}
                </span>
                <span className="sr-only">, {unread} unread</span>
              </>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
