import Image from 'next/image';
import { ExternalLink, Shield, Swords, Zap } from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatCompact } from '@/lib/format';
import { rarityStyle } from '@/lib/rarity-styles';
import type { DisplayCard } from '@/lib/card-types';

import { RarityBadge } from './rarity-badge';

/** Compact stat pill used on the card face. */
function Stat({ icon, value, label }: { icon: React.ReactNode; value: number; label: string }) {
  return (
    <div
      className="flex flex-col items-center rounded-lg bg-surface-sunken/80 px-2 py-1.5 ring-1 ring-surface-border"
      title={label}
    >
      <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-400">
        {icon}
        {label}
      </span>
      <span className="font-mono text-sm font-semibold tabular-nums text-white">{value}</span>
    </div>
  );
}

interface WikiCardProps {
  card: DisplayCard;
  /** Adds a hover-lift and scales the artwork. */
  interactive?: boolean;
  className?: string;
  /** Reveal animation, applied when a pack is opened. */
  revealDelayMs?: number;
}

/**
 * A single playable card.
 *
 * Server component by default: it renders inside the app router's server
 * tree, so `next/image` optimisation and the RSC payload both work without
 * shipping any client JavaScript for the card itself.
 */
export function WikiCard({ card, interactive = true, className, revealDelayMs }: WikiCardProps) {
  const categories = card.categories.slice(0, 3);

  return (
    <article
      style={{
        ...rarityStyle(card.rarity),
        // Stagger pack reveals by passing an increasing delay per card.
        animationDelay: revealDelayMs !== undefined ? `${revealDelayMs}ms` : undefined,
      }}
      className={cn(
        'card-frame group flex flex-col',
        interactive && 'hover:-translate-y-1',
        revealDelayMs !== undefined && 'animate-reveal-card',
        className,
      )}
    >
      {/* Artwork. Wikimedia hosts are allow-listed in next.config.mjs. */}
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-surface-sunken">
        {card.imageUrl ? (
          <Image
            src={card.imageUrl}
            alt={card.displayTitle}
            fill
            sizes="(max-width: 640px) 90vw, (max-width: 1024px) 45vw, 300px"
            className="object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full items-center justify-center bg-gradient-to-br from-surface-raised to-surface-sunken p-4 text-center text-xs text-slate-500">
            No image available for this article
          </div>
        )}

        <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-2 bg-gradient-to-b from-black/70 to-transparent p-2.5">
          <RarityBadge rarity={card.rarity} explain />
          <span
            className="rounded-full bg-black/60 px-2 py-0.5 font-mono text-[11px] tabular-nums text-slate-200"
            title={`${card.pageviews.toLocaleString()} pageviews in the last 30 days`}
          >
            {formatCompact(card.pageviews)} views
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3 p-3.5">
        <header>
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-white">
            {card.displayTitle}
          </h3>
          {card.snippet ? (
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-400">
              {card.snippet}
            </p>
          ) : null}
        </header>

        {categories.length > 0 ? (
          <ul className="flex flex-wrap gap-1">
            {categories.map((category) => (
              <li
                key={category}
                className="max-w-[9rem] truncate rounded bg-surface-sunken px-1.5 py-0.5 text-[10px] text-slate-400 ring-1 ring-surface-border"
                title={category}
              >
                {category}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-auto grid grid-cols-3 gap-2">
          <Stat icon={<Swords className="h-3 w-3" />} value={card.atk} label="ATK" />
          <Stat icon={<Shield className="h-3 w-3" />} value={card.def} label="DEF" />
          <Stat icon={<Zap className="h-3 w-3" />} value={card.power} label="PWR" />
        </div>

        <a
          href={card.pageUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 self-start text-[11px] text-slate-500 transition-colors hover:text-blue-400"
        >
          Read the article
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </div>
    </article>
  );
}
