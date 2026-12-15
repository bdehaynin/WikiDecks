/**
 * components/legal/legal-page.tsx
 * ---------------------------------------------------------------------------
 * Shared frame and typography for the /legal/* pages.
 */

import Link from 'next/link';
import type { ReactNode } from 'react';

import { LEGAL_LAST_UPDATED } from '@/lib/legal';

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
              <Link key={link.href} href={link.href} className="text-blue-400 hover:text-blue-300">
                {link.label}
              </Link>
            ),
          )}
        </nav>
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        <p className="text-xs text-slate-500">Last updated: {LEGAL_LAST_UPDATED}</p>
      </header>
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
    <a href={`mailto:${address}`} className="text-blue-400 underline underline-offset-2">
      {address}
    </a>
  );
}
