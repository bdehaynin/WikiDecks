/**
 * components/trade-value-check.tsx
 * ---------------------------------------------------------------------------
 * Estimated worth of each side of an offer: every card at its usual price
 * plus coins. A hint only - players may still send or accept an uneven offer.
 * The offer window shows it on one line, under the picked cards.
 */

import { botCardValue } from '@/lib/bots';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import type { RarityTier } from '@/lib/scoring';
import { tradeBalance } from '@/lib/trades';

export interface TradeSide {
  cards: readonly { id: string; rarity: string }[];
  coins: number;
}

function sideWorth({ cards, coins }: TradeSide): number {
  return cards.reduce((sum, card) => sum + botCardValue(card.rarity as RarityTier, card.id), coins);
}

export function TradeValueCheck({
  give,
  receive,
  oneLine = false,
}: {
  give: TradeSide;
  receive: TradeSide;
  oneLine?: boolean;
}) {
  const giveValue = sideWorth(give);
  const receiveValue = sideWorth(receive);
  const balance = tradeBalance(giveValue, receiveValue);
  const verdict = (
    <span
      className={cn(
        'font-semibold',
        balance.tone === 'fair'
          ? 'text-emerald-700 dark:text-emerald-300'
          : 'text-amber-700 dark:text-amber-300',
      )}
    >
      {balance.label}
    </span>
  );
  const box = {
    'data-testid': 'trade-value-check',
    title: "Estimated from each card's usual price, plus WikiCoins.",
  };

  if (oneLine) {
    return (
      <p
        {...box}
        className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-ink-muted"
      >
        {verdict}
        <span>You give ≈ {formatNumber(giveValue)}</span>
        <span>You get ≈ {formatNumber(receiveValue)}</span>
      </p>
    );
  }

  return (
    <div {...box} className="rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-ink-muted">Value check</span>
        {verdict}
      </div>
      <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-blue-400/70" aria-hidden>
        <div
          className="bg-amber-400"
          style={{ width: `${Math.round(balance.giveShare * 100)}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between font-mono text-[11px] tabular-nums text-ink-muted">
        <span>Your side ≈ {formatNumber(giveValue)}</span>
        <span>Their side ≈ {formatNumber(receiveValue)}</span>
      </div>
    </div>
  );
}
