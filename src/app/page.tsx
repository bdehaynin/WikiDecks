import Link from 'next/link';
import { BookMarked, PackageOpen, Sparkles } from 'lucide-react';

import { PACKS, packOddsForTier } from '@/lib/packs';
import { RARITY_LABELS, RARITY_TIERS, rarityRank } from '@/lib/scoring';
import { formatNumber } from '@/lib/format';
import type { DisplayCard } from '@/lib/card-types';
import { getFeaturedCards, getCatalogueCards } from '@/lib/server/cards';

import { WikiCard } from '@/components/wiki-card';
import { LandingInstallCta } from '@/components/mobile-install-banner';

/**
 * Cards are generated from live Wikipedia metrics and read from the catalogue,
 * so this page must never be statically prerendered.
 */
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  // Resolve both queries concurrently; neither depends on the other.
  const [featured, catalogue] = await Promise.all([getFeaturedCards(4), getCatalogueCards(60)]);

  const totals = summarise(catalogue.cards);

  return (
    <div className="space-y-14">
      {/* ---------------------------------------------------------------- Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-surface-border bg-surface-raised/60 px-6 py-12 sm:px-10">
        <div
          aria-hidden
          className="absolute inset-0 bg-gradient-to-br from-blue-600/20 via-transparent to-violet-600/20"
        />
        <div className="relative max-w-3xl">
          <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-blue-500/15 px-3 py-1 text-xs font-medium text-blue-300 ring-1 ring-inset ring-blue-500/30">
            <Sparkles className="h-3.5 w-3.5" aria-hidden />
            Powered by the English Wikipedia
          </p>
          <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Collect the encyclopedia.
          </h1>
          <p className="mt-3 text-base leading-relaxed text-slate-400">
            Every card is a real Wikipedia article, and its stats are measured from that
            article&rsquo;s live data — not invented by a designer. Rarity comes from how many
            people read the page in the last 30 days. ATK comes from how long it is. DEF comes from
            how well it is sourced.
          </p>

          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/pack" className="btn-primary">
              <PackageOpen className="h-4 w-4" aria-hidden />
              Open a booster pack
            </Link>
            <Link href="/collection" className="btn-ghost">
              <BookMarked className="h-4 w-4" aria-hidden />
              Browse the collection
            </Link>
            <LandingInstallCta />
          </div>

          {totals ? (
            <dl className="mt-9 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Stat label="Cards in catalogue" value={formatNumber(totals.cards)} />
              <Stat label="Rare and above" value={formatNumber(totals.rare)} />
              <Stat label="Total 30d views" value={formatNumber(totals.pageviews)} />
              <Stat
                label="Pool source"
                value={catalogue.source === 'database' ? 'Database' : 'Live API'}
              />
            </dl>
          ) : null}
        </div>
      </section>

      {/* --------------------------------------------------- How cards are made */}
      <section aria-labelledby="how-it-works">
        <SectionHeading
          id="how-it-works"
          title="How a card is measured"
          description="Three Wikimedia endpoints feed three stats. Nothing is hand-authored."
        />

        <div className="grid gap-4 md:grid-cols-3">
          <Explainer
            title="Rarity"
            tier="From pageviews"
            endpoint="Wikimedia Pageviews API"
            formula="30-day total views bucketed into seven tiers"
            detail="A page read by millions of people is rarer than a page read by dozens. The thresholds are tuned so each tier stays meaningfully populated."
          />
          <Explainer
            title="ATK"
            tier="From article length"
            endpoint="MediaWiki action API (prop=info)"
            formula="20 + 45 × (log₁₀(bytes) − 3)"
            detail="Long articles carry more material, so they hit harder. The logarithm is what keeps a 1 KB stub and a 200 KB feature from being 200× apart."
          />
          <Explainer
            title="DEF"
            tier="From editorial quality"
            endpoint="MediaWiki action API (revisions, categories, links)"
            formula="0.5·refs + 0.25·categories + 0.25·links"
            detail="Sourcing is Wikipedia's core standard, so references count for half the stat. Each signal saturates, so a thousand citations is not twice as good as five hundred."
          />
        </div>
      </section>

      {/* ----------------------------------------------------- Featured cards */}
      <section aria-labelledby="featured">
        <SectionHeading
          id="featured"
          title="Featured cards"
          description="The highest-rarity cards currently in the catalogue."
          action={
            <Link href="/collection" className="text-sm text-blue-400 hover:text-blue-300">
              See all →
            </Link>
          }
        />

        {featured.length > 0 ? (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {featured.map((card) => (
              <li key={card.id}>
                <WikiCard card={card} />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyPanel
            message={
              catalogue.notice ?? 'The catalogue is empty. Run `npm run db:seed` to fill it.'
            }
          />
        )}
      </section>

      {/* --------------------------------------------------------- Pack teaser */}
      <section aria-labelledby="packs">
        <SectionHeading
          id="packs"
          title="Booster packs"
          description="Published odds per card. The pack opening is deterministic, so a seed always reproduces the same result."
        />

        <ul className="grid gap-4 md:grid-cols-3">
          {PACKS.map((pack) => (
            <li key={pack.id}>
              <Link
                href={`/pack?packId=${pack.id}`}
                className={`group flex h-full flex-col rounded-xl border bg-gradient-to-br p-5 transition-transform hover:-translate-y-1 ${pack.accent}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-white">{pack.name}</h3>
                  <span className="font-mono text-sm tabular-nums text-amber-300">
                    {formatNumber(pack.cost)}c
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-slate-400">{pack.description}</p>

                <p className="mt-4 text-xs font-medium uppercase tracking-wider text-slate-500">
                  {pack.cardCount} cards · chance per pack
                </p>
                <ul className="mt-2 space-y-1">
                  {RARITY_TIERS.filter((tier) => packOddsForTier(pack, tier) >= 0.1).map((tier) => (
                    <li key={tier} className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">{RARITY_LABELS[tier]}</span>
                      <span className="font-mono tabular-nums text-slate-300">
                        {packOddsForTier(pack, tier).toFixed(1)}%
                      </span>
                    </li>
                  ))}
                </ul>

                <span className="mt-auto pt-4 text-sm font-medium text-blue-400 group-hover:text-blue-300">
                  Open this pack →
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Presentational helpers (kept local: they are not reused elsewhere)
// ---------------------------------------------------------------------------

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="mt-0.5 font-mono text-lg tabular-nums text-white">{value}</dd>
    </div>
  );
}

function SectionHeading({
  id,
  title,
  description,
  action,
}: {
  id: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id={id} className="text-xl font-semibold tracking-tight text-white">
          {title}
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">{description}</p>
      </div>
      {action}
    </div>
  );
}

function Explainer({
  title,
  tier,
  endpoint,
  formula,
  detail,
}: {
  title: string;
  tier: string;
  endpoint: string;
  formula: string;
  detail: string;
}) {
  return (
    <article className="panel flex flex-col p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-white">{title}</h3>
        <span className="rounded bg-surface-sunken px-2 py-0.5 text-[10px] uppercase tracking-wider text-slate-400 ring-1 ring-surface-border">
          {tier}
        </span>
      </div>

      <p className="mt-3 font-mono text-xs text-blue-300">{formula}</p>
      <p className="mt-3 text-sm leading-relaxed text-slate-400">{detail}</p>

      <p className="mt-auto pt-4 text-[11px] text-slate-600">{endpoint}</p>
    </article>
  );
}

function EmptyPanel({ message }: { message: string }) {
  return (
    <div className="panel p-10 text-center">
      <p className="text-sm text-slate-400">{message}</p>
    </div>
  );
}

/** Aggregate figures for the hero stats row. */
function summarise(cards: readonly DisplayCard[]) {
  if (cards.length === 0) return null;

  let rare = 0;
  let pageviews = 0;
  for (const card of cards) {
    if (rarityRank(card.rarity) >= rarityRank('RARE')) rare += 1;
    pageviews += card.pageviews;
  }

  return { cards: cards.length, rare, pageviews };
}
