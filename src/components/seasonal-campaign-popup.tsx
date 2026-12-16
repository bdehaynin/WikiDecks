'use client';

/**
 * components/seasonal-campaign-popup.tsx
 * ---------------------------------------------------------------------------
 * The seasonal offer popup (Christmas: "Give PRO as a gift").
 *
 * Shown once per player per yearly run (`lib/campaigns.ts`), a few seconds
 * after a signed-in page loads, never over pack openings, battles or forms.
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
import { formatCents } from '@/lib/products';
import { PRO_GIFT_MAX_DISCOUNT, PRO_GIFT_MIN_PRICE_CENTS } from '@/lib/pro-gifts';

import { GiftArt } from './gift-art';
import { GiftProModal } from './gift-pro-modal';
import { ModalShell } from './modal-shell';
import { usePurchaseLock } from './price-provider';
import type { PurchaseLock } from '@/lib/purchases';

const SHOW_DELAY_MS = 2_500;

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

  useEffect(() => {
    if (status !== 'authenticated' || shown || handled) return;
    const previewId = new URLSearchParams(window.location.search).get('campaign-preview');
    const preview = previewId ? campaignById(previewId) : null;
    if (preview) {
      setShown({ campaign: preview, key: `preview:${preview.id}` });
      return;
    }
    if (purchaseLock || !campaignPopupAllowedOn(pathname)) return;
    const active = activeCampaign();
    if (!active) return;
    const key = campaignSeenKey(active.instanceKey);
    if (readSeen(key)) return;
    const timer = window.setTimeout(() => {
      // Never stack over another dialog (a gift surprise, a store, a trade):
      // try again on the next page instead.
      if (document.querySelector('[role="dialog"]')) return;
      setShown({ campaign: active.campaign, key });
    }, SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [status, pathname, purchaseLock, shown, handled]);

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
    <ModalShell title={campaign.title} onClose={onDismiss} bare className="overflow-hidden p-0">
      <div className="!mt-0 bg-gradient-to-b from-slate-900 to-slate-800">
        <GiftArt className="h-auto w-full" />
      </div>
      <div className="space-y-4 px-6 pb-6 text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-3 py-1 text-xs font-semibold text-[var(--pro-text)] ring-1 ring-inset ring-amber-400/30">
          <Sparkles className="h-3.5 w-3.5" aria-hidden />
          {campaign.badge}
        </span>
        <h2 className="text-xl font-extrabold text-ink">
          {campaign.title.split(/(PRO)/).map((part, index) =>
            part === 'PRO' ? (
              <span key={index} className="text-amber-500">
                PRO
              </span>
            ) : (
              part
            ),
          )}
        </h2>
        <p className="text-sm leading-relaxed text-ink-secondary">{campaign.body}</p>
        <p className="text-xs text-ink-muted">
          From {formatCents(PRO_GIFT_MIN_PRICE_CENTS)} · up to {PRO_GIFT_MAX_DISCOUNT}% off for 1
          year
        </p>
        <button
          type="button"
          onClick={onAccept}
          disabled={locked !== null}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--pro-action-bg)] px-4 py-3 text-sm font-bold text-[var(--pro-action-text)] ring-1 ring-inset ring-[var(--pro-action-border)] transition-colors hover:bg-[var(--pro-action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Gift className="h-4 w-4" aria-hidden />
          {locked ? locked.label : campaign.cta}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="text-sm font-medium text-ink-muted hover:text-ink-body"
        >
          Later
        </button>
      </div>
    </ModalShell>
  );
}
