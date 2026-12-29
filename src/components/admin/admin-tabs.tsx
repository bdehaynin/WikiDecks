import Link from 'next/link';

import { SECTION_TABS, sectionTab } from '@/components/section-tabs';

/** The owner's two pages, with how many reports wait. */
export function AdminTabs({ page, waiting }: { page: 'visits' | 'reports'; waiting: number }) {
  return (
    <nav aria-label="Owner pages" className={SECTION_TABS}>
      <Link
        href="/admin"
        aria-current={page === 'visits' ? 'page' : undefined}
        className={sectionTab(page === 'visits')}
      >
        Visits
      </Link>
      <Link
        href="/admin/reports"
        aria-current={page === 'reports' ? 'page' : undefined}
        className={sectionTab(page === 'reports')}
      >
        {waiting > 0 ? `Reports (${waiting})` : 'Reports'}
      </Link>
    </nav>
  );
}
