'use client';

/**
 * components/sales-terms-consent-host.tsx
 * ---------------------------------------------------------------------------
 * The Terms of Sale dialog shown before a player's first real-money checkout
 * (and again when the terms version changes). Mounted once in the app shell;
 * `startCheckout` opens it through `requestSalesTermsConsent`.
 *
 * The box records two things at once, as EU consumer law expects for digital
 * content: acceptance of the Terms of Sale, and the request for immediate
 * delivery with the acknowledgement that the 14-day withdrawal right is then
 * lost. Nothing is pre-ticked.
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';

import { registerSalesTermsConsentHost } from '@/lib/sales-terms-consent';

import { ModalShell } from './modal-shell';

export function SalesTermsConsentHost() {
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const resolver = useRef<((accepted: boolean) => void) | null>(null);

  useEffect(
    () =>
      registerSalesTermsConsentHost((resolve) => {
        // A second request while open supersedes the first (declined).
        resolver.current?.(false);
        resolver.current = resolve;
        setChecked(false);
        setOpen(true);
      }),
    [],
  );

  function finish(accepted: boolean) {
    const resolve = resolver.current;
    resolver.current = null;
    setOpen(false);
    resolve?.(accepted);
  }

  if (!open) return null;

  return (
    <ModalShell title="Before you pay" onClose={() => finish(false)} inContent>
      <div className="space-y-4 text-sm text-ink-body">
        <p>
          WikiCoins, booster packs and PRO are digital content delivered to your account right after
          payment.
        </p>
        <label className="flex items-start gap-3 rounded-lg border border-surface-border bg-surface-sunken p-3">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0"
          />
          <span className="text-xs leading-relaxed">
            I accept the{' '}
            <Link
              href="/legal/terms"
              target="_blank"
              className="text-blue-400 underline underline-offset-2 hover:text-blue-300"
            >
              Terms of Sale
            </Link>
            . I ask for immediate delivery and acknowledge that I lose my 14-day right of withdrawal
            once the content is delivered.
          </span>
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={() => finish(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!checked}
            onClick={() => finish(true)}
          >
            Continue to payment
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
