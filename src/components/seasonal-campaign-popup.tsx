'use client';

/**
 * components/seasonal-campaign-popup.tsx
 * ---------------------------------------------------------------------------
 * The seasonal offer popup (Christmas: "Give PRO as a gift").
 *
 * Shown once per player per yearly run (`lib/campaigns.ts`), a few seconds
 * after a signed-in page loads, never over pack openings, battles or forms.
 * A brand-new player sees it only once they have opened a first pack, so the
 * first visit is about the game, not an offer.
 * "Later", the close button and Escape all count as seen. It stays hidden
 * while real-money sales are closed (paused everywhere, or in the visitor's
 * country): advertising a gift that cannot be bought would only frustrate.
 *
 * `?campaign-preview=<id>` shows a campaign immediately, whatever the date,
 * seen state or sales lock, so it can be reviewed on a Preview deployment.
 */

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Gift, Sparkles } from 'lucide-react';

import {
  activeCampaign,
  campaignById,
  campaignPopupAllowedOn,
  campaignSeenKey,
  type SeasonalCampaign,
} from '@/lib/campaigns';
import { getFirstSteps } from '@/lib/api-client';
import { formatCents } from '@/lib/products';
import { PRO_GIFT_MAX_DISCOUNT, PRO_GIFT_MIN_PRICE_CENTS } from '@/lib/pro-gifts';

import { GiftArt, PRO_CTA, PRO_FOIL, PRO_HOLO_SURFACE, PRO_PILL } from './gift-art';
import { GiftProModal } from './gift-pro-modal';
import { ModalShell } from './modal-shell';
import { useFirstVisitMemory } from './first-visit-guide';
import { usePurchaseLock } from './price-provider';
import type { PurchaseLock } from '@/lib/purchases';

const SHOW_DELAY_MS = 2_500;
/** How long a "no pack opened yet" answer is trusted before asking again. */
const NO_PACK_RECHECK_MS = 60_000;

let openedPackKnown = false;
let noPackCheckedAt = 0;

/** True once the player owns a card. Fails closed: no answer, no popup. */
async function hasOpenedAPack(): Promise<boolean> {
  if (openedPackKnown) return true;
  if (Date.now() - noPackCheckedAt < NO_PACK_RECHECK_MS) return false;
  try {
    const view = await getFirstSteps();
    openedPackKnown = view.steps.some((step) => step.id === 'open_pack' && step.done);
  } catch {
    openedPackKnown = false;
  }
  if (!openedPackKnown) noPackCheckedAt = Date.now();
  return openedPackKnown;
}

/** Test hook: forget what this tab learned about the player's packs. */
export function resetOpenedPackMemory(): void {
  openedPackKnown = false;
  noPackCheckedAt = 0;
}

function readSeen(key: string): boolean {
  try {
    return window.localStorage.getItem(key) !== null;
  } catch {
    // Storage blocked: show nothing rather than on every page load.
    return true;
  }
}

function markSeen(key: string): void {
  try {
    window.localStorage.setItem(key, new Date().toISOString());
  } catch {
    /* Nothing to remember it in. */
  }
}

export function SeasonalCampaignPopup() {
  const { status } = useSession();
  const pathname = usePathname();
  const purchaseLock = usePurchaseLock();
  const [shown, setShown] = useState<{ campaign: SeasonalCampaign; key: string } | null>(null);
  const [gifting, setGifting] = useState(false);
  const [handled, setHandled] = useState(false);
  // The guide's strip shows on three pages only, but the newcomer follows it everywhere.
  const { memory } = useFirstVisitMemory();
  const inGuide = Boolean(memory?.started && !memory.done);

  useEffect(() => {
    if (status !== 'authenticated' || shown || handled) return;
    const previewId = new URLSearchParams(window.location.search).get('campaign-preview');
    const preview = previewId ? campaignById(previewId) : null;
    if (preview) {
      setShown({ campaign: preview, key: `preview:${preview.id}` });
      return;
    }
    if (purchaseLock || inGuide || !campaignPopupAllowedOn(pathname)) return;
    const active = activeCampaign();
    if (!active) return;
    const key = campaignSeenKey(active.instanceKey);
    if (readSeen(key)) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      // Never stack over another dialog (a gift surprise, a store, a trade):
      // try again on the next page instead. A new player following the
      // first-visit guide finishes it first.
      if (document.querySelector('[role="dialog"], [data-first-visit-guide]')) return;
      // A player with no card yet has not seen what the gift is for.
      if (!(await hasOpenedAPack()) || cancelled) return;
      if (document.querySelector('[role="dialog"], [data-first-visit-guide]')) return;
      setShown({ campaign: active.campaign, key });
    }, SHOW_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [status, pathname, purchaseLock, inGuide, shown, handled]);

  if (gifting) return <GiftProModal onClose={() => setGifting(false)} />;
  if (!shown) return null;

  const { campaign, key } = shown;
  const dismiss = () => {
    markSeen(key);
    setHandled(true);
    setShown(null);
  };
  const accept = () => {
    dismiss();
    setGifting(true);
  };

  return (
    <CampaignPromo
      campaign={campaign}
      locked={purchaseLock}
      onAccept={accept}
      onDismiss={dismiss}
    />
  );
}

/** The popup itself, without the when-to-show logic. */
export function CampaignPromo({
  campaign,
  locked,
  onAccept,
  onDismiss,
}: {
  campaign: SeasonalCampaign;
  locked: PurchaseLock | null;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <ModalShell
      title={campaign.title}
      onClose={onDismiss}
      bare
      inContent
      className={`overflow-hidden border-amber-500/40 p-0 dark:border-amber-400/30 ${PRO_HOLO_SURFACE}`}
    >
      <div aria-hidden className={PRO_FOIL} />
      <GiftArt className="relative !mt-0 h-auto w-full" />
      <div className="relative space-y-3 px-6 pb-6 text-center">
        <span className={`${PRO_PILL} px-3 py-1 text-xs`}>
          <Sparkles className="h-3.5 w-3.5" aria-hidden />
          {campaign.badge}
        </span>
        <h2 className="font-display text-2xl font-bold text-[var(--ink)]">
          {campaign.title.split(/(PRO)/).map((part, index) =>
            part === 'PRO' ? (
              <span
                key={index}
                className="bg-gradient-to-r from-amber-500 to-violet-600 bg-clip-text text-transparent dark:from-amber-300 dark:to-violet-300"
              >
                PRO
              </span>
            ) : (
              part
            ),
          )}
        </h2>
        <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {campaign.body}
        </p>
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
          From {formatCents(PRO_GIFT_MIN_PRICE_CENTS)} · up to {PRO_GIFT_MAX_DISCOUNT}% off for a
          year
        </p>
        <div className="space-y-1 pt-2">
          <button type="button" onClick={onAccept} disabled={locked !== null} className={PRO_CTA}>
            <Gift className="h-5 w-5" aria-hidden />
            {locked ? locked.label : campaign.cta}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="w-full rounded-lg py-2 text-sm font-medium text-slate-500 transition-colors hover:text-[var(--ink)] dark:text-slate-400"
          >
            Later
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
