/**
 * components/house-badge.tsx
 * ---------------------------------------------------------------------------
 * The "Run by the game" label for game-run accounts, lots and guilds, and the
 * auction-house note that explains Quill the Merchant's rules to players.
 */

import { HOUSE_LABEL, HOUSE_MERCHANT_NAME, HOUSE_OPENING_PRICES } from '@/lib/house';
import { RARITY_LABELS, type RarityTier } from '@/lib/scoring';

export function HouseBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-200 ${className}`}
      title="A game-run account, not a player"
    >
      {HOUSE_LABEL}
    </span>
  );
}

/** One-line rule reminder shown on a house lot's page. */
export function HouseLotRules() {
  return (
    <p className="rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs text-amber-100">
      {HOUSE_MERCHANT_NAME} is run by the game, not a player. The opening price comes from the
      fixed rarity table, Quill never bids, and the final price is set by players&apos; bids
      only. Coins paid to Quill leave the game.
    </p>
  );
}

/** Auction-house note: who Quill is and the opening-price table. */
export function HouseMerchantNote() {
  const prices = Object.entries(HOUSE_OPENING_PRICES) as Array<[RarityTier, number]>;
  return (
    <details className="panel group p-4 text-sm">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 font-semibold text-ink">
        Daily lots from {HOUSE_MERCHANT_NAME}
        <HouseBadge />
        <span className="text-xs font-normal text-slate-500 group-open:hidden">How it works</span>
      </summary>
      <div className="mt-3 space-y-2 text-xs text-slate-400">
        <p>
          Every day at 00:00 UTC, {HOUSE_MERCHANT_NAME} (a game-run seller, not a player) lists
          an Uncommon, a Rare and a Super Rare, plus an Ultra Rare on Sundays. Lots close at
          23:30 UTC.
        </p>
        <p>
          Opening prices follow this fixed table:{' '}
          {prices.map(([tier, price], index) => (
            <span key={tier} className="text-slate-300">
              {RARITY_LABELS[tier]} {price}
              {index < prices.length - 1 ? ' · ' : ''}
            </span>
          ))}{' '}
          WikiCoins. Quill never bids, so every raise comes from a player. Coins paid to Quill
          leave the game, and these sales are left out of the market price history.
        </p>
      </div>
    </details>
  );
}
