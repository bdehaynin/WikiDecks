/**
 * lib/sales-terms-consent.ts
 * ---------------------------------------------------------------------------
 * Bridge between `startCheckout` (plain module code) and the consent dialog
 * mounted once in the app shell (`SalesTermsConsentHost`).
 *
 * `requestSalesTermsConsent()` resolves `true` when the player ticks the box
 * and confirms, `false` when they close the dialog (or no host is mounted).
 */

type Resolver = (accepted: boolean) => void;
type Opener = (resolve: Resolver) => void;

let opener: Opener | null = null;

/** Called by the dialog host on mount; returns the unregister function. */
export function registerSalesTermsConsentHost(open: Opener): () => void {
  opener = open;
  return () => {
    if (opener === open) opener = null;
  };
}

export function requestSalesTermsConsent(): Promise<boolean> {
  return new Promise((resolve) => {
    if (!opener) {
      resolve(false);
      return;
    }
    opener(resolve);
  });
}
