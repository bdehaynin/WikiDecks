import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache, type CSSProperties } from 'react';

import { CardPageActions } from '@/components/card-page-actions';
import { CardPagePitch } from '@/components/card-page-pitch';
import { CardTilt } from '@/components/cards/card-tilt';
import { NewcomerOnly } from '@/components/newcomer-only';
import { ReaderDuel } from '@/components/reader-duel';
import { WikiCard } from '@/components/wiki-card';
import { APP_NAME } from '@/lib/brand';
import type { DisplayCard } from '@/lib/card-types';
import { cn } from '@/lib/cn';
import {
  cardPageDescription,
  cardPageTitle,
  cardStructuredData,
  jsonLdScript,
  summarize,
  WIKIPEDIA_TEXT_LICENSE,
} from '@/lib/card-seo';
import { formatNumber } from '@/lib/format';
import { packOddsForTier, STANDARD_BOOSTER_DEFINITION } from '@/lib/packs';
import { RARITY_COLORS } from '@/lib/rarity-styles';
import { readerRounds } from '@/lib/reader-rounds';
import { isRarityAtLeast } from '@/lib/scoring';
import { getLandingCards, getShareCard } from '@/lib/server/cards';
import { SHARE_SKIN } from '@/lib/server/share-image';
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

/** A drop of the card's rarity, for tiers rare enough to brag about. */
function rarityOdds(card: DisplayCard): string | null {
  if (!isRarityAtLeast(card.rarity, 'SUPER_RARE')) return null;
  const packs = Math.round(100 / packOddsForTier(STANDARD_BOOSTER_DEFINITION, card.rarity));
  return `Found in 1 of ${formatNumber(packs)} packs`;
}

/**
 * Public share page for one card, written for someone who has never played:
 * the card, a round of play, then what the game offers. Anyone can open it
 * (the middleware does not run on `/card/*`); the preview image comes from
 * the sibling `opengraph-image.tsx`.
 */
export default async function CardSharePage({ params }: Props) {
  const card = await loadCard((await params).id);
  if (!card) notFound();

  const { carousel, features } = await getLandingCards();
  const others = [...carousel, ...features]
    .filter((other) => other.wikiTitle !== card.wikiTitle)
    // Dozens of category names per card that this page never shows.
    .map((other) => ({ ...other, categories: [] }));
  const rounds = readerRounds(card, others);
  const played = new Set(rounds.flat().map((other) => other.wikiTitle));
  // One card per tier, so the fan shows what the rarities look like.
  const fan = (['RARE', 'SUPER_RARE', 'LEGENDARY', 'ULTRA_RARE'] as const).flatMap(
    (rarity) =>
      others.find((other) => other.rarity === rarity && !played.has(other.wikiTitle)) ?? [],
  );
  const odds = rarityOdds(card);
  const colors = RARITY_COLORS[card.rarity];

  return (
    <div className="space-y-14 md:space-y-20">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdScript(cardStructuredData(card, siteOrigin(), SITE_NAME)),
        }}
      />

      <section className="flex flex-col items-center gap-5 pt-4 md:min-h-[32rem] md:flex-row md:justify-center md:gap-16">
        <div className="relative isolate w-60 shrink-0 md:w-80">
          <div
            aria-hidden
            className="share-card-glow"
            style={{ '--glow': colors.glow } as CSSProperties}
          />
          <div className="motion-safe:animate-float-slow">
            <CardTilt>
              <WikiCard
                card={card}
                size="lg"
                gridDensity="large"
                interactive={false}
                action={null}
                priority
                skipArticleFetch
              />
            </CardTilt>
          </div>
        </div>
        <div className="flex min-w-0 max-w-md flex-col items-center gap-3 text-center [overflow-wrap:anywhere] md:items-start md:gap-4 md:text-left">
          <p className="flex flex-wrap items-center justify-center gap-2 text-sm font-semibold text-ink-secondary">
            <span
              className="rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider text-white"
              style={{ background: SHARE_SKIN[card.rarity].pill }}
            >
              {card.rarityLabel}
            </span>
            {odds}
          </p>
          <h1
            className={cn(
              'font-bold tracking-tight text-ink',
              card.displayTitle.length > 32 ? 'text-2xl md:text-4xl' : 'text-4xl md:text-5xl',
              'leading-tight md:leading-tight',
            )}
          >
            {card.displayTitle}
          </h1>
          <p className="text-base leading-relaxed text-ink-body">{summarize(card.snippet, 400)}</p>
          <NewcomerOnly>
            <p className="text-base leading-relaxed text-ink-secondary">
              {APP_NAME} turns Wikipedia into trading cards. Can you pull this one?
            </p>
          </NewcomerOnly>
          <CardPageActions card={card} />
        </div>
      </section>

      <NewcomerOnly>
        {rounds.length > 0 ? <ReaderDuel rounds={rounds} /> : null}
        <CardPagePitch cards={fan} />
      </NewcomerOnly>

      {card.pageUrl ? (
        // Reads as the first lines of the footer right below it.
        <p className="!-mb-10 text-xs text-ink-muted [overflow-wrap:anywhere]">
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
    </div>
  );
}
