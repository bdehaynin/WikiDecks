'use client';

/**
 * components/pro-card.tsx
 * ---------------------------------------------------------------------------
 * The PRO offer. It has its own file because the coin store in the header
 * shows it on every page: next to the pack opener, it would make every page
 * load the pack opener too.
 */

import { useState } from 'react';
import { Gavel, Gift, Layers, Sparkles, Swords, Timer, type LucideIcon } from 'lucide-react';

import { errorMessage, startCheckout } from '@/lib/api-client';
import { PRO_PRICE_USD_MONTHLY, TIER_LIMITS } from '@/lib/pro';

import { usePrices, usePurchaseLock } from './price-provider';
import { useToast } from './toast-provider';

const PRO_PERKS: Array<{ Icon: LucideIcon; lead: string; rest: string }> = [
  {
    Icon: Timer,
    lead: 'Packs faster',
    rest: `a new pack every ${TIER_LIMITS.PRO.freePackCooldownMs / 60_000} minutes instead of ${TIER_LIMITS.FREE.freePackCooldownMs / 60_000}.`,
  },
  {
    Icon: Gift,
    lead: 'A PRO pack every day',
    rest: `${TIER_LIMITS.PRO.proDailyPackSize} cards with boosted rarity odds, free once a day.`,
  },
  {
    Icon: Swords,
    lead: 'More battles',
    rest: `send up to ${TIER_LIMITS.PRO.dailyDuels} battle challenges a day instead of ${TIER_LIMITS.FREE.dailyDuels}; accepting one never counts.`,
  },
  {
    Icon: Gavel,
    lead: 'More auctions',
    rest: `${TIER_LIMITS.PRO.maxActiveAuctions} active auctions instead of ${TIER_LIMITS.FREE.maxActiveAuctions}.`,
  },
];

/** PRO upsell for FREE players: what it unlocks, the exact USD price, one button. */
export function ProCard() {
  const { formatPrice, chargeFor } = usePrices();
  const purchaseLock = usePurchaseLock();
  const { notify } = useToast();
  const [pending, setPending] = useState(false);
  const cents = Math.round(PRO_PRICE_USD_MONTHLY * 100);
  const price = formatPrice(cents);

  async function subscribe() {
    if (pending) return;
    setPending(true);
    try {
      const session = await startCheckout('pro', undefined, undefined, chargeFor(cents));
      if (!session.url)
        throw new Error(
          'The payment page did not open. You have not been charged. Please try again.',
        );
      window.location.href = session.url;
    } catch (cause) {
      notify(errorMessage(cause, 'Checkout failed. Please try again.'));
      setPending(false);
    }
  }

  return (
    // Holographic "special printing" treatment in both themes, same idea as
    // a holo-rare card frame - but the base tone flips per theme (see the
    // sidebar Go Pro button for the same split): a dark card reads as
    // premium on the dark theme, while that same dark card looked like a
    // mismatched black box dropped onto the light theme, so light mode gets
    // a pearly amber/violet tint instead.
    <section
      aria-label="WikiDecks PRO"
      className="relative w-full overflow-hidden rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-100 via-rose-50 to-violet-100 p-5 shadow-[0_10px_26px_-16px_rgba(109,40,217,.35)] dark:border-amber-400/30 dark:from-[#1b1530] dark:via-[#241a3d] dark:to-[#120f22] dark:shadow-[0_18px_38px_-18px_rgba(0,0,0,.6)]"
    >
      {/* Foil sweep, the same recipe as the shiny card variant (see
          wiki-card.tsx's shiny-foil overlay) so PRO's "special" treatment
          matches the rest of the game instead of inventing a new one -
          tuned lighter for the light-mode tint so it still reads on white. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-2xl bg-[linear-gradient(115deg,transparent_30%,rgba(217,119,6,.18)_45%,rgba(124,58,237,.18)_50%,rgba(217,119,6,.18)_55%,transparent_70%)] bg-[length:200%_100%] motion-safe:animate-foil dark:bg-[linear-gradient(115deg,transparent_30%,rgba(252,211,77,.18)_45%,rgba(196,181,253,.22)_50%,rgba(252,211,77,.18)_55%,transparent_70%)]"
      />
      <div className="relative flex items-start gap-3">
        <span
          aria-hidden
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400/20 to-violet-500/20 ring-1 ring-inset ring-amber-400/40 dark:ring-amber-300/30"
        >
          <Sparkles className="h-5 w-5 text-amber-600 dark:text-amber-300" />
        </span>
        <div>
          <h2 className="text-lg font-bold text-[var(--ink)]">WikiDecks PRO</h2>
        </div>
      </div>
      <ul className="relative mt-4 space-y-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        {PRO_PERKS.map(({ Icon, lead, rest }) => (
          <li key={lead} className="flex items-start gap-3">
            <Icon
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300"
              aria-hidden
            />
            <span>
              <strong className="font-semibold text-[var(--ink)]">{lead}</strong>, {rest}
            </span>
          </li>
        ))}
        <li className="flex items-start gap-3">
          <Layers
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300"
            aria-hidden
          />
          <span>
            <strong className="font-semibold text-[var(--ink)]">{price} per month</strong>, billed
            by Stripe, cancel anytime in Settings.
          </span>
        </li>
      </ul>
      <button
        type="button"
        onClick={() => void subscribe()}
        disabled={purchaseLock !== null || pending}
        className="relative mt-5 block w-full rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 px-4 py-3.5 text-center text-base font-bold text-white transition-transform hover:scale-[1.01] disabled:opacity-60"
      >
        {purchaseLock ? purchaseLock.label : pending ? 'Opening checkout…' : 'Subscribe to PRO'}
      </button>
    </section>
  );
}
