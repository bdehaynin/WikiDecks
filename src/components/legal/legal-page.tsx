/**
 * components/legal/legal-page.tsx
 * ---------------------------------------------------------------------------
 * Shared frame and typography for the /legal/* pages.
 */

import Link from 'next/link';
import type { ReactNode } from 'react';

import { LEGAL_LAST_UPDATED, legalDetailsComplete } from '@/lib/legal';

const LINKS = [
  { href: '/legal/terms', label: 'Terms of Use and Sale' },
  { href: '/legal/privacy', label: 'Privacy Policy' },
  { href: '/legal/notice', label: 'Legal notice' },
] as const;

export function LegalPage({
  title,
  current,
  children,
}: {
  title: string;
  current: (typeof LINKS)[number]['href'];
  children: ReactNode;
}) {
  return (
    <article className="mx-auto max-w-3xl space-y-6 py-4">
      <header className="space-y-2">
        <nav aria-label="Legal pages" className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {LINKS.map((link) =>
            link.href === current ? (
              <span key={link.href} className="font-semibold text-ink">
                {link.label}
              </span>
            ) : (
              <Link key={link.href} href={link.href} className="text-ink-accent hover:underline">
                {link.label}
              </Link>
            ),
          )}
        </nav>
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        <p className="text-xs text-ink-muted">Last updated: {LEGAL_LAST_UPDATED}</p>
      </header>
      {legalDetailsComplete() ? null : (
        <aside
          role="note"
          className="panel space-y-1 border-l-4 border-blue-400 p-4 text-sm leading-relaxed text-ink-body"
        >
          <p className="font-semibold text-ink">WikiDecks is a free personal project for now.</p>
          <p>
            Real-money purchases are not open. The publisher details marked [To be completed] will
            be filled in before any sale opens, and these pages will be updated then.
          </p>
        </aside>
      )}
      <div className="panel space-y-6 p-5 text-sm leading-relaxed text-ink-body sm:p-6">
        {children}
      </div>
    </article>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

export function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

export function Mail({ address }: { address: string | null }) {
  if (!address) return <span>[To be completed]</span>;
  return (
    <a href={`mailto:${address}`} className="text-ink-accent underline underline-offset-2">
      {address}
    </a>
  );
}
