import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { CardPageActions } from '@/components/card-page-actions';
import { WikiCard } from '@/components/wiki-card';
import { APP_NAME } from '@/lib/brand';
import {
  cardPageDescription,
  cardPageTitle,
  cardStructuredData,
  jsonLdScript,
  summarize,
  WIKIPEDIA_TEXT_LICENSE,
} from '@/lib/card-seo';
import { formatNumber } from '@/lib/format';
import { getShareCard } from '@/lib/server/cards';
import { siteOrigin } from '@/lib/site';

/**
 * Cached for a day and built on first visit (no card is built at deploy
 * time). The page is the same for every visitor, so search crawlers and
 * shared links are mostly answered from the CDN instead of a function call.
 */
export const revalidate = 86400;
export const dynamicParams = true;
export function generateStaticParams(): Array<{ id: string }> {
  return [];
}

const loadCard = cache(getShareCard);

type Props = { params: Promise<{ id: string }> };

const SITE_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? APP_NAME;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const card = await loadCard((await params).id);
  if (!card) return { title: 'Card not found', robots: { index: false } };
  const title = cardPageTitle(card);
  const description = cardPageDescription(card);
  const url = `/card/${card.id}`;
  return {
    title,
    description,
    alternates: { canonical: url },
    // Flagged (adult or very graphic) cards stay reachable by link, not by search.
    robots: card.isSensitive ? { index: false, follow: true } : undefined,
    openGraph: { title, description, type: 'website', url, siteName: SITE_NAME },
    twitter: { card: 'summary_large_image', title, description },
  };
}

/**
 * Public share page for one card. Anyone can open it (the middleware does
 * not run on `/card/*`); the preview image comes from the sibling
 * `opengraph-image.tsx`.
 */
export default async function CardSharePage({ params }: Props) {
  const card = await loadCard((await params).id);
  if (!card) notFound();

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-8 py-6 sm:flex-row sm:items-start">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdScript(cardStructuredData(card, siteOrigin(), SITE_NAME)),
        }}
      />
      <div className="w-64 shrink-0">
        <WikiCard card={card} interactive={false} priority skipArticleFetch />
      </div>
      <section className="w-full min-w-0 flex-1 space-y-4 text-center [overflow-wrap:anywhere] sm:text-left">
        <p className="text-xs uppercase tracking-widest text-ink-muted">A WikiDecks card</p>
        <h1 className="text-3xl font-bold tracking-tight text-ink">{card.displayTitle}</h1>
        <p className="text-sm text-ink-secondary">
          {card.rarityLabel} · ATK {formatNumber(card.atk)} · DEF {formatNumber(card.def)} · Power{' '}
          {formatNumber(card.power)}
        </p>
        <p className="text-sm leading-relaxed text-ink-body">{summarize(card.snippet, 400)}</p>
        <CardPageActions cardId={(await params).id} pageUrl={card.pageUrl || null} />
        <p className="text-xs text-ink-muted">
          Every card is a Wikipedia article. Its rarity follows how often the article is read.
        </p>
        {card.pageUrl ? (
          <p className="text-xs text-ink-muted">
            Text from the Wikipedia article{' '}
            <a className="underline" href={card.pageUrl} target="_blank" rel="noopener noreferrer">
              {card.displayTitle}
            </a>
            , available under{' '}
            <a
              className="underline"
              href={WIKIPEDIA_TEXT_LICENSE}
              target="_blank"
              rel="noopener noreferrer license"
            >
              CC BY-SA 4.0
            </a>
            .
          </p>
        ) : null}
      </section>
    </div>
  );
}
