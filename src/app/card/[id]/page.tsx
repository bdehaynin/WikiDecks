import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { WikiCard } from '@/components/wiki-card';
import { getCurrentUserId } from '@/lib/auth/session';
import { formatNumber } from '@/lib/format';
import { getShareCard } from '@/lib/server/cards';

export const dynamic = 'force-dynamic';

const loadCard = cache(getShareCard);

type Props = { params: Promise<{ id: string }> };

function summary(text: string, max = 160): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const card = await loadCard((await params).id);
  if (!card) return { title: 'Card not found' };
  const title = `${card.displayTitle} · ${card.rarityLabel}`;
  const description = `ATK ${formatNumber(card.atk)} · DEF ${formatNumber(card.def)}. ${summary(card.snippet, 120)}`;
  return {
    title,
    description,
    alternates: { canonical: `/card/${card.id}` },
    openGraph: { title, description, type: 'website', url: `/card/${card.id}` },
    twitter: { card: 'summary_large_image', title, description },
  };
}

/**
 * Public share page for one card. Anyone with the link can see it (the
 * middleware lets `/card/*` through); the preview image comes from the
 * sibling `opengraph-image.tsx`.
 */
export default async function CardSharePage({ params }: Props) {
  const card = await loadCard((await params).id);
  if (!card) notFound();
  const signedIn = (await getCurrentUserId()) !== null;

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-8 py-6 sm:flex-row sm:items-start">
      <div className="w-64 shrink-0">
        <WikiCard card={card} interactive={false} priority skipArticleFetch />
      </div>
      <section className="flex-1 space-y-4 text-center sm:text-left">
        <p className="text-xs uppercase tracking-widest text-ink-muted">A WikiDecks card</p>
        <h1 className="text-3xl font-bold tracking-tight text-ink">{card.displayTitle}</h1>
        <p className="text-sm text-ink-secondary">
          {card.rarityLabel} · ATK {formatNumber(card.atk)} · DEF {formatNumber(card.def)} · Power{' '}
          {formatNumber(card.power)}
        </p>
        <p className="text-sm leading-relaxed text-ink-body">{summary(card.snippet, 400)}</p>
        <div className="flex flex-wrap justify-center gap-3 sm:justify-start">
          {signedIn ? (
            <Link className="btn-primary" href="/catalog">
              Open the catalog
            </Link>
          ) : (
            <>
              <Link className="btn-primary" href="/register">
                Start collecting
              </Link>
              <Link className="btn-ghost" href="/catalog">
                Browse the catalog
              </Link>
            </>
          )}
          {card.pageUrl ? (
            <a
              className="btn-ghost text-ink-accent"
              href={card.pageUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Read on Wikipedia →
            </a>
          ) : null}
        </div>
        <p className="text-xs text-ink-muted">
          Every card is a Wikipedia article. Its rarity follows how often the article is read.
        </p>
      </section>
    </div>
  );
}
