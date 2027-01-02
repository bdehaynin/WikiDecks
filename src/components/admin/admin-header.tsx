import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

import { SECTION_TABS, sectionTab } from '@/components/section-tabs';

/** The top of the owner's pages: the way back, what the page is for, and the other pages. */
export function AdminHeader({
  page,
  waiting,
  title,
  intro,
}: {
  page: 'visits' | 'feedback' | 'reports' | 'transfers' | 'coins';
  /** How many of each wait to be read. */
  waiting: { reports: number; feedback: number };
  title: string;
  intro: string;
}) {
  return (
    <header className="space-y-4">
      <Link href="/settings" className="btn-ghost !px-3 !py-1.5 text-sm">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to Settings
      </Link>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        <p className="mt-1 text-sm text-ink-muted">{intro} Only you can see this page.</p>
      </div>
      <nav aria-label="Owner pages" className={`${SECTION_TABS} flex-wrap`}>
        <Link
          href="/admin"
          aria-current={page === 'visits' ? 'page' : undefined}
          className={sectionTab(page === 'visits')}
        >
          Visits
        </Link>
        <Link
          href="/admin/feedback"
          aria-current={page === 'feedback' ? 'page' : undefined}
          className={sectionTab(page === 'feedback')}
        >
          {waiting.feedback > 0 ? `Feedback (${waiting.feedback})` : 'Feedback'}
        </Link>
        <Link
          href="/admin/reports"
          aria-current={page === 'reports' ? 'page' : undefined}
          className={sectionTab(page === 'reports')}
        >
          {waiting.reports > 0 ? `Reports (${waiting.reports})` : 'Reports'}
        </Link>
        <Link
          href="/admin/transfers"
          aria-current={page === 'transfers' ? 'page' : undefined}
          className={sectionTab(page === 'transfers')}
        >
          Transfers
        </Link>
        <Link
          href="/admin/coins"
          aria-current={page === 'coins' ? 'page' : undefined}
          className={sectionTab(page === 'coins')}
        >
          Coins
        </Link>
      </nav>
    </header>
  );
}
